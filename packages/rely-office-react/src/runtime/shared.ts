// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import type { DocumentBytes, ErrorCode, Limits } from '../model.js';

/** What a WebAssembly module of this package is loaded from: a URL, a Response, bytes or a module. */
export type WasmSource = string | URL | Response | BufferSource | WebAssembly.Module;

/** An error of rely-office, with the stable code of what went wrong. */
export class RelyOfficeError extends Error {
  override readonly name = 'RelyOfficeError';

  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * A workbook too large to edit: more than `limit` cells with content (`cellCount`), when it is
 * opened for editing, or after an edit that was refused for it. The file stays as it is: the
 * host offers its download and its PDF preview, which no editable limit applies to.
 */
export class WorkbookTooLargeToEditError extends RelyOfficeError {
  declare readonly code: 'WORKBOOK_TOO_LARGE_TO_EDIT';

  constructor(
    /** The cells with content the workbook holds, or would hold after the refused edit. */
    readonly cellCount: number,
    /** The most cells with content it may hold to be edited. */
    readonly limit: number,
    message = `the workbook holds ${cellCount} cells with content, past the limit of ${limit} for editing`,
  ) {
    super('WORKBOOK_TOO_LARGE_TO_EDIT', message);
  }
}

/**
 * The spreadsheet engine stopped in the middle of a call (a WebAssembly trap: a bug of the
 * engine, never a refusal of an edit). The workbook object it happened on cannot be used again,
 * not even freed: the host opens the workbook again from its last saved or shared version.
 */
export class SheetEngineError extends RelyOfficeError {
  declare readonly code: 'ENGINE_FAILURE';

  constructor(
    message = 'the spreadsheet engine stopped on an internal error; open the workbook again',
    options?: { cause?: unknown },
  ) {
    super('ENGINE_FAILURE', message);
    if (options && 'cause' in options) Object.defineProperty(this, 'cause', { value: options.cause, configurable: true });
  }
}

// What wasm-bindgen throws on an object whose last call trapped and left it borrowed.
const POISONED = /while it was borrowed|recursive use of an object detected/;

/**
 * The error as a `SheetEngineError` when it says the engine trapped: a `WebAssembly.RuntimeError`,
 * or the borrow error wasm-bindgen throws on an object a trap left behind; `null` otherwise.
 */
export function toSheetEngineError(error: unknown): SheetEngineError | null {
  if (error instanceof SheetEngineError) return error;
  const trapped = typeof WebAssembly !== 'undefined' && error instanceof WebAssembly.RuntimeError;
  if (trapped || (error instanceof Error && POISONED.test(error.message))) {
    return new SheetEngineError(undefined, { cause: error });
  }
  return null;
}

const CODED_MESSAGE = /^([A-Z_]+): ([\s\S]*)$/;
const TOO_LARGE_NUMBERS = /(\d+) cells with content, past the limit of (\d+)/;

/** Run a wasm call, turning its coded `Error` into a `RelyOfficeError`. */
export function call<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    const match = error instanceof Error ? CODED_MESSAGE.exec(error.message) : null;
    if (match) {
      const numbers = match[1] === 'WORKBOOK_TOO_LARGE_TO_EDIT' ? TOO_LARGE_NUMBERS.exec(match[2]!) : null;
      if (numbers) throw new WorkbookTooLargeToEditError(Number(numbers[1]), Number(numbers[2]), match[2]);
      throw new RelyOfficeError(match[1] as ErrorCode, match[2]!);
    }
    throw error;
  }
}

/** The document as a `Uint8Array`, without copying a view. */
export function toBytes(input: DocumentBytes): Uint8Array {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('rely-office: the document must be a Uint8Array or an ArrayBuffer');
}

export function toFileName(fileName: string | null | undefined): string | undefined {
  return fileName === undefined || fileName === null ? undefined : String(fileName);
}

export function toLimitsJson(limits: Limits | null | undefined): string | undefined {
  return limits === undefined || limits === null ? undefined : JSON.stringify(limits);
}
