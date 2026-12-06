// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! rely-office-render for JavaScript, through wasm-bindgen.
//!
//! A module of its own, apart from the reading one, so a process that only extracts text never
//! loads the typesetter. The boundary follows the reading module: options cross as JSON, the
//! summary of a render answers as JSON, the PDF and the images cross as their own byte arrays,
//! and a failure throws an `Error` whose message starts with its stable code.

use rely_office_render::{
    BoardRenderRequest, BoardScope, Fidelity, PageImages, RenderError, RenderRequest, Rendered,
    RenderedBoard, Renderer, render_limits,
};
use rely_office_wasm::{Failure, parse_limits_over};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

/// The options of a render; a field left out keeps its default.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RenderOptions {
    pdf: Option<bool>,
    thumbnail_width: Option<u32>,
    page_images: Option<PageImagesOptions>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PageImagesOptions {
    pixels_per_point: f64,
    max_pages: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RenderedSummary {
    format: &'static str,
    fidelity: &'static str,
    page_count: usize,
    truncated: bool,
    has_pdf: bool,
    has_thumbnail: bool,
    page_image_count: usize,
}

/// The failure of a render, with the codes of the reading module for what the reader refused.
fn render_failure(error: RenderError) -> Failure {
    match error {
        RenderError::Office(error) => Failure::from(error),
        RenderError::UnsupportedFormat(format) => Failure {
            code: "UNSUPPORTED_FORMAT",
            message: format!("{} cannot be rendered", format.as_str()),
        },
        RenderError::Typeset(message) => Failure {
            code: "TYPESET_FAILED",
            message,
        },
        RenderError::Export(message) => Failure {
            code: "EXPORT_FAILED",
            message,
        },
    }
}

/// Build the request of a render from its options and limits JSON.
///
/// # Errors
///
/// `INVALID_OPTIONS` for options it cannot read, `INVALID_LIMITS` for limits it cannot read.
pub fn render_request(
    options_json: Option<&str>,
    limits_json: Option<&str>,
) -> Result<RenderRequest, Failure> {
    let options: RenderOptions = match options_json.map(str::trim).filter(|json| !json.is_empty()) {
        Some(json) => serde_json::from_str::<Option<RenderOptions>>(json)
            .map_err(|error| Failure {
                code: "INVALID_OPTIONS",
                message: format!("invalid render options: {error}"),
            })?
            .unwrap_or_default(),
        None => RenderOptions::default(),
    };
    Ok(RenderRequest {
        pdf: options.pdf.unwrap_or(true),
        thumbnail_width: options.thumbnail_width,
        page_images: options.page_images.map(|images| PageImages {
            pixels_per_point: images.pixels_per_point,
            max_pages: images.max_pages,
        }),
        limits: parse_limits_over(limits_json, render_limits())?,
    })
}

/// A renderer for JavaScript: fonts are added one file at a time, and the typesetter is set up
/// on the first render after the last font.
/// How a board is drawn: `{ scope: "board" | "frame" | "framesAsPages", frameId, pdf, png, svg,
/// pixelsPerUnit }`.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BoardRenderOptions {
    scope: Option<String>,
    frame_id: Option<String>,
    pdf: Option<bool>,
    png: Option<bool>,
    svg: Option<bool>,
    pixels_per_unit: Option<f64>,
}

fn invalid_options(message: String) -> Failure {
    Failure {
        code: "INVALID_OPTIONS",
        message,
    }
}

/// The request of a board render from its options JSON.
///
/// # Errors
///
/// `INVALID_OPTIONS` for options it cannot read, or a frame scope without a frame.
pub fn board_render_request(options_json: Option<&str>) -> Result<BoardRenderRequest, Failure> {
    let options: BoardRenderOptions =
        match options_json.map(str::trim).filter(|json| !json.is_empty()) {
            Some(json) => serde_json::from_str::<Option<BoardRenderOptions>>(json)
                .map_err(|error| invalid_options(format!("invalid board render options: {error}")))?
                .unwrap_or_default(),
            None => BoardRenderOptions::default(),
        };
    let scope = match (options.scope.as_deref(), options.frame_id) {
        (None | Some("board"), _) => BoardScope::Board,
        (Some("framesAsPages"), _) => BoardScope::FramesAsPages,
        (Some("frame"), Some(id)) => BoardScope::Frame(id),
        (Some("frame"), None) => {
            return Err(invalid_options("a frame scope needs frameId".to_owned()));
        }
        (Some(other), _) => {
            return Err(invalid_options(format!(
                "scope is board, frame or framesAsPages, not {other}"
            )));
        }
    };
    let defaults = BoardRenderRequest::default();
    Ok(BoardRenderRequest {
        scope,
        pdf: options.pdf.unwrap_or(defaults.pdf),
        png: options.png.unwrap_or(defaults.png),
        svg: options.svg.unwrap_or(defaults.svg),
        pixels_per_unit: options
            .pixels_per_unit
            .filter(|value| value.is_finite())
            .unwrap_or(defaults.pixels_per_unit),
    })
}

#[wasm_bindgen(js_name = Renderer)]
#[derive(Default)]
pub struct RendererHandle {
    font_files: Vec<Vec<u8>>,
    renderer: Option<Renderer>,
    board_media: Vec<rely_office_core::BoardMedia>,
}

#[wasm_bindgen(js_class = Renderer)]
impl RendererHandle {
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Add a font file (TrueType or OpenType).
    #[wasm_bindgen(js_name = addFont)]
    pub fn add_font(&mut self, bytes: Vec<u8>) {
        self.font_files.push(bytes);
        self.renderer = None;
    }

    /// How many font faces the renderer holds once set up.
    /// Add an image of the next board drawn, under the path its image objects name.
    #[wasm_bindgen(js_name = addBoardMedia)]
    pub fn add_board_media(&mut self, path: String, bytes: Vec<u8>) {
        self.board_media
            .push(rely_office_core::BoardMedia { path, bytes });
    }

    /// Draw a board from its `board.json`; the images added with `addBoardMedia` go with it.
    ///
    /// # Errors
    ///
    /// An `Error` whose message starts with the failure code.
    #[wasm_bindgen(js_name = renderBoard)]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen hands an optional string over owned; it has no Option<&str>"
    )]
    pub fn render_board(
        &mut self,
        board_json: &str,
        options_json: Option<String>,
    ) -> Result<RenderedBoardHandle, JsError> {
        self.render_board_json(board_json, options_json.as_deref())
            .map_err(|failure| JsError::new(&failure.error_message()))
    }

    #[wasm_bindgen(js_name = fontCount)]
    pub fn font_count(&mut self) -> usize {
        self.renderer().font_count()
    }

    /// Render a document.
    ///
    /// # Errors
    ///
    /// An `Error` whose message starts with the failure code.
    #[wasm_bindgen]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen hands an optional string over owned; it has no Option<&str>"
    )]
    pub fn render(
        &mut self,
        bytes: &[u8],
        file_name: Option<String>,
        options_json: Option<String>,
        limits_json: Option<String>,
    ) -> Result<RenderedHandle, JsError> {
        self.render_document(
            bytes,
            file_name.as_deref(),
            options_json.as_deref(),
            limits_json.as_deref(),
        )
        .map_err(|failure| JsError::new(&failure.error_message()))
    }
}

impl RendererHandle {
    /// Draw a live room's board, normalised first, with the images added since the last board.
    ///
    /// # Errors
    ///
    /// `INVALID_BOARD`, `UNSUPPORTED_VERSION`, `INVALID_OPTIONS`, or a failure to typeset.
    pub fn render_board_json(
        &mut self,
        board_json: &str,
        options_json: Option<&str>,
    ) -> Result<RenderedBoardHandle, Failure> {
        let media = std::mem::take(&mut self.board_media);
        let request = board_render_request(options_json)?;
        let (board, _) = rely_office_core::board::normalise_board(board_json.as_bytes())?;
        let rendered = self
            .renderer()
            .render_board(&board, &media, &request)
            .map_err(render_failure)?;
        Ok(RenderedBoardHandle::new(rendered))
    }

    fn renderer(&mut self) -> &Renderer {
        self.renderer
            .get_or_insert_with(|| Renderer::new(self.font_files.iter().cloned()))
    }

    /// Render a document, with the failure as a value.
    ///
    /// # Errors
    ///
    /// The failure of the options, the limits or the render.
    pub fn render_document(
        &mut self,
        bytes: &[u8],
        file_name: Option<&str>,
        options_json: Option<&str>,
        limits_json: Option<&str>,
    ) -> Result<RenderedHandle, Failure> {
        let request = render_request(options_json, limits_json)?;
        let rendered = self
            .renderer()
            .render(bytes, file_name, &request)
            .map_err(render_failure)?;
        RenderedHandle::new(rendered)
    }
}

/// What a render produced, held until JavaScript takes the bytes.
#[wasm_bindgen]
pub struct RenderedHandle {
    json: String,
    pdf: Option<Vec<u8>>,
    thumbnail: Option<Vec<u8>>,
    page_images: Vec<Vec<u8>>,
}

impl RenderedHandle {
    fn new(rendered: Rendered) -> Result<Self, Failure> {
        let summary = RenderedSummary {
            format: rendered.format.as_str(),
            fidelity: match rendered.fidelity {
                Fidelity::Layout => "layout",
                Fidelity::Text => "text",
            },
            page_count: rendered.page_count,
            truncated: rendered.truncated,
            has_pdf: rendered.pdf.is_some(),
            has_thumbnail: rendered.thumbnail.is_some(),
            page_image_count: rendered.page_images.len(),
        };
        let json = serde_json::to_string(&summary).map_err(|error| Failure {
            code: "INTERNAL",
            message: error.to_string(),
        })?;
        Ok(Self {
            json,
            pdf: rendered.pdf,
            thumbnail: rendered.thumbnail,
            page_images: rendered.page_images,
        })
    }
}

#[wasm_bindgen]
impl RenderedHandle {
    /// `{ format, fidelity, pageCount, truncated, hasPdf, hasThumbnail, pageImageCount }`.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn json(&self) -> String {
        self.json.clone()
    }

    /// The PDF, moved out of the handle: a second call returns none.
    #[wasm_bindgen(js_name = takePdf)]
    pub fn take_pdf(&mut self) -> Option<Vec<u8>> {
        self.pdf.take()
    }

    /// The thumbnail PNG, moved out of the handle.
    #[wasm_bindgen(js_name = takeThumbnail)]
    pub fn take_thumbnail(&mut self) -> Option<Vec<u8>> {
        self.thumbnail.take()
    }

    /// The PNG of page `index`, moved out of the handle.
    #[wasm_bindgen(js_name = takePageImage)]
    pub fn take_page_image(&mut self, index: usize) -> Option<Vec<u8>> {
        self.page_images
            .get_mut(index)
            .map(std::mem::take)
            .filter(|image| !image.is_empty())
    }
}

/// A board drawn, its outputs kept here until they are taken.
#[wasm_bindgen]
pub struct RenderedBoardHandle {
    json: String,
    pdf: Option<Vec<u8>>,
    png: Vec<Vec<u8>>,
    svg: Vec<String>,
}

impl RenderedBoardHandle {
    fn new(rendered: RenderedBoard) -> Self {
        let json = serde_json::json!({
            "pageCount": rendered.page_count,
            "hasPdf": rendered.pdf.is_some(),
            "pngCount": rendered.png.len(),
            "svgCount": rendered.svg.len(),
        })
        .to_string();
        Self {
            json,
            pdf: rendered.pdf,
            png: rendered.png,
            svg: rendered.svg,
        }
    }
}

#[wasm_bindgen]
impl RenderedBoardHandle {
    /// `{ pageCount, hasPdf, pngCount, svgCount }`.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn json(&self) -> String {
        self.json.clone()
    }

    /// The PDF, moved out of the handle.
    #[wasm_bindgen(js_name = takePdf)]
    pub fn take_pdf(&mut self) -> Option<Vec<u8>> {
        self.pdf.take()
    }

    /// The PNG of page `index`, moved out of the handle.
    #[wasm_bindgen(js_name = takePng)]
    pub fn take_png(&mut self, index: usize) -> Option<Vec<u8>> {
        self.png
            .get_mut(index)
            .map(std::mem::take)
            .filter(|image| !image.is_empty())
    }

    /// The SVG of page `index`, moved out of the handle.
    #[wasm_bindgen(js_name = takeSvg)]
    pub fn take_svg(&mut self, index: usize) -> Option<String> {
        self.svg
            .get_mut(index)
            .map(std::mem::take)
            .filter(|svg| !svg.is_empty())
    }
}

#[cfg(test)]
mod tests;
