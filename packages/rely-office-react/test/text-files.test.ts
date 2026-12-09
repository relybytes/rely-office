// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Text files: a file read and written back without an edit keeps its bytes, encoding and marks.

import { readTextFile, textNeedsUnicode, writeTextFile } from '../src/text/text-files.js';

const b = (...values: number[]) => new Uint8Array(values);
const utf8 = (s: string) => new TextEncoder().encode(s);
const roundTrip = (bytes: Uint8Array) => [...writeTextFile(readTextFile(bytes)).bytes];

describe('text file round trips', () => {
  test.each([
    ['UTF-8 plain', utf8('caffè\nlatte\n')],
    ['UTF-8 BOM CRLF', b(0xef, 0xbb, 0xbf, ...utf8('uno\r\ndue\r\n'))],
    ['UTF-16LE BOM CRLF', b(0xff, 0xfe, 0x61, 0x00, 0x0d, 0x00, 0x0a, 0x00, 0x62, 0x00)],
    ['UTF-16BE BOM', b(0xfe, 0xff, 0x00, 0x61, 0x00, 0xe8)],
    ['Windows-1252 euro and accents', b(0x80, 0x20, 0xe8, 0xe9, 0x0d, 0x0a, 0x9c)],
    ['Windows-1252 undefined bytes 0x81 0x8D 0x8F 0x90 0x9D', b(0x61, 0x81, 0x8d, 0x8f, 0x90, 0x9d, 0xe8)],
    ['UTF-8 with a BOM then a zero-width no-break space', b(0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61)],
    ['UTF-16LE with a BOM then a zero-width no-break space', b(0xff, 0xfe, 0xff, 0xfe, 0x61, 0x00)],
    ['UTF-16BE with a BOM then a zero-width no-break space', b(0xfe, 0xff, 0xfe, 0xff, 0x00, 0x61)],
  ])('%s is written back byte for byte', (_name, bytes) => {
    expect(roundTrip(bytes)).toEqual([...bytes]);
  });

  test('a Windows-1252 file with an undefined byte keeps its encoding on save', () => {
    const file = readTextFile(b(0x61, 0x81, 0xe8));
    expect(file.encoding).toBe('windows-1252');
    expect(textNeedsUnicode(file.text)).toBe(false);
    expect(writeTextFile(file).encoding).toBe('windows-1252');
  });

  test('a U+FEFF after the byte order mark stays in the text', () => {
    expect(readTextFile(b(0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61)).text).toBe('﻿a');
    expect(readTextFile(b(0xff, 0xfe, 0xff, 0xfe, 0x61, 0x00)).text).toBe('﻿a');
  });

  test('a character Windows-1252 cannot write still turns the save into UTF-8, and says so', () => {
    const file = readTextFile(b(0x61, 0xe8));
    expect(textNeedsUnicode('a π')).toBe(true);
    const out = writeTextFile({ ...file, text: 'è π' });
    expect(out.encoding).toBe('utf-8');
    expect(new TextDecoder().decode(out.bytes)).toBe('è π');
  });
});
