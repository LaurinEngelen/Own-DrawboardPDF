import { execFile } from 'node:child_process';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MAX_BYTES = 25 * 1024 * 1024;
const LANG_RE = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

const PS_PREAMBLE = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime] | Out-Null
`;

const PS_RECOGNIZE = `${PS_PREAMBLE}
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and
  $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}

$engine = $null
if ($env:OCR_LANG) {
  $langObj = [Windows.Globalization.Language]::new($env:OCR_LANG)
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langObj)
  if (-not $engine) {
    throw "OCR-Sprache '$($env:OCR_LANG)' ist nicht installiert."
  }
} else {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $engine) {
    $first = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Select-Object -First 1
    if ($first) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($first) }
  }
}
if (-not $engine) {
  throw 'Keine Windows-OCR-Sprache installiert. Bitte ein Sprachpaket in den Windows-Einstellungen hinzufügen.'
}

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:OCR_FILE)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $lines = @(foreach ($line in $result.Lines) {
    $words = @(foreach ($word in $line.Words) {
      $r = $word.BoundingRect
      @{ text = $word.Text; x = [double]$r.X; y = [double]$r.Y; w = [double]$r.Width; h = [double]$r.Height }
    })
    @{ text = $line.Text; words = $words }
  })
  @{ text = $result.Text; lines = $lines } | ConvertTo-Json -Depth 6 -Compress
} finally {
  $stream.Dispose()
}
`;

const PS_LANGUAGES = `${PS_PREAMBLE}
$langs = @(foreach ($l in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
  @{ tag = $l.LanguageTag; name = $l.DisplayName }
})
ConvertTo-Json -InputObject $langs -Depth 3 -Compress
`;

function runPowerShell(script, env = {}) {
  if (process.platform !== 'win32') return Promise.reject(new Error('Windows-OCR ist nur unter Windows verfügbar.'));
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: 30000, maxBuffer: 10 * 1024 * 1024, windowsHide: true, env: { ...process.env, ...env } },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message || 'Unbekannter OCR-Fehler').trim();
          reject(new Error(msg));
          return;
        }
        resolve(stdout.trim());
      },
    );
  });
}

function toBuffer(bytes) {
  if (bytes instanceof ArrayBuffer) return Buffer.from(bytes);
  if (ArrayBuffer.isView(bytes)) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  throw new Error('Ungültige Bilddaten für OCR.');
}

/** Verfügbare Windows-OCR-Sprachen als [{tag, name}]. */
export async function listOcrLanguages() {
  if (process.platform !== 'win32') return [];
  const out = await runPowerShell(PS_LANGUAGES);
  if (!out) return [];
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** Führt Windows-OCR auf PNG-Bytes aus. Liefert {text, lines: [{text, words: [{text, x, y, w, h}]}]}. */
export async function recognizePng(bytes, lang) {
  const buf = toBuffer(bytes);
  if (!buf.length) throw new Error('Leere Bilddaten für OCR.');
  if (buf.length > MAX_BYTES) throw new Error('Bilddaten für OCR sind zu groß (max. 25 MB).');
  if (lang !== undefined && lang !== null && lang !== '') {
    if (typeof lang !== 'string' || !LANG_RE.test(lang)) throw new Error('Ungültiger OCR-Sprachcode.');
  }
  const tmp = join(tmpdir(), `drawboard-ocr-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
  try {
    await writeFile(tmp, buf);
    const out = await runPowerShell(PS_RECOGNIZE, { OCR_FILE: tmp, OCR_LANG: lang || '' });
    if (!out) return { text: '', lines: [] };
    const res = JSON.parse(out);
    return {
      text: typeof res.text === 'string' ? res.text : '',
      lines: Array.isArray(res.lines) ? res.lines : [],
    };
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
