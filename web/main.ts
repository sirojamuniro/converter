interface Meta { width: number; height: number; durationSec: number; sizeBytes: number; container: string; videoCodec: string; }
interface Preset { id: string; label: string; }
interface UploadResp { uploadId: string; metadata: Meta; allowedOptions: { presets: Preset[]; resolutions: number[] }; }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let uploadId = "";
let videoDuration = 0;
let videoHeight = 0;
let currentMode: "video" | "gif" = "video";
let currentFileName = "";

const RESOLUTIONS = ["keep", 480, 720, 1080, 1440, 2160];
const FPSS = ["keep", 24, 25, 30, 50, 60];
const BITRATES = ["auto", 5, 10, 20, 50, 100];

const RES_DESCS = [
  "Gunakan resolusi asli video",
  "Definisi rendah - hemat kuota dan penyimpanan",
  "Definisi standar - resolusi yang digunakan untuk sebagian besar video TikTok",
  "Definisi tinggi - sangat jernih dan tajam (Rekomendasi Shopee/Instagram) 💎",
  "Resolusi super tinggi - detail ekstra tajam 💜",
  "Resolusi Ultra HD - kualitas bioskop 💜"
];

const FPS_DESCS = [
  "Pertahankan frame rate asli bawaan video",
  "Tingkat bingkai sinematik standar (24 fps)",
  "Tingkat bingkai standar Eropa/PAL (25 fps)",
  "Pemutaran standar yang mulus (30 fps)",
  "Pemutaran aksi sangat mulus (50 fps)",
  "Pemutaran aksi profesional tingkat tinggi (60 fps)"
];

const BITRATE_DESCS = [
  "Gunakan bitrate rekomendasi otomatis (CRF)",
  "Bitrate rendah - ukuran file sangat kecil (5 Mbps)",
  "Mbps yang direkomendasikan untuk video ini (10)",
  "Bitrate tinggi - kualitas premium (20 Mbps)",
  "Bitrate ultra tinggi - kualitas profesional (50 Mbps)",
  "Bitrate tanpa rugi - detail sempurna (100 Mbps)"
];

function show(id: string, on = true) { ($(id) as HTMLElement).hidden = !on; }
function fail(msg: string) { const e = $("error"); e.textContent = msg; e.hidden = false; }

function showToast(msg: string) {
  const toast = $("toast");
  toast.textContent = msg;
  toast.hidden = false;
  // Remove and re-add to restart animation
  toast.style.animation = "none";
  void toast.offsetHeight; // force reflow
  toast.style.animation = "";
  // Hide after animation completes
  setTimeout(() => { toast.hidden = true; }, 2600);
}

function updateSliderFill(el: HTMLInputElement) {
  const val = Number(el.value);
  const max = Number(el.max);
  const pct = (val / max) * 100;
  el.style.setProperty("--value-percent", `${pct}%`);
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

async function upload(file: File) {
  show("error", false);
  if (file.size > 200 * 1024 * 1024) return fail("That file is larger than 200 MB.");
  const body = new FormData(); body.append("file", file);
  const res = await fetch("/api/upload", { method: "POST", body });
  if (!res.ok) { const j = await res.json().catch(() => ({})); return fail(j.message ?? "Upload failed."); }
  const data = (await res.json()) as UploadResp;
  uploadId = data.uploadId;
  videoDuration = data.metadata.durationSec;
  videoHeight = data.metadata.height;

  const isReplace = currentFileName !== "";
  currentFileName = file.name;

  // Show file info bar, hide drop zone
  show("drop", false);
  $("fileName").textContent = file.name;
  $("fileSizeText").textContent = `${formatFileSize(file.size)} · ${data.metadata.width}×${data.metadata.height} · ${data.metadata.durationSec.toFixed(1)}s`;
  show("fileInfo");

  // Show appropriate toast
  showToast(isReplace ? `✅ File diganti: ${file.name}` : `✅ File terupload: ${file.name}`);

  renderDetected(data.metadata);
  renderOptions(data.allowedOptions, data.metadata);
}

function renderDetected(m: Meta) {
  $("detected").innerHTML =
    `<strong>Detected:</strong> ${m.width}×${m.height}, ${m.durationSec.toFixed(1)}s, ` +
    `${(m.sizeBytes / 1048576).toFixed(1)} MB <span class="muted">(${m.videoCodec}, ${m.container})</span>`;
  show("detected");
}

function updateEstimatedSize() {
  if (!videoDuration) return;
  if (currentMode === "gif") {
    $("sizeEstimate").textContent = "Perkiraan ukuran file: -- MB (Mode GIF)";
    return;
  }
  const bitrateSlider = $("bitrateSlider") as HTMLInputElement;
  const idx = Number(bitrateSlider.value);
  const bitrate = BITRATES[idx];
  if (bitrate === "auto") {
    $("sizeEstimate").textContent = "Perkiraan ukuran file: -- MB (Auto)";
    return;
  }
  const estSize = (((bitrate as number) + 0.192) * videoDuration) / 8;
  $("sizeEstimate").textContent = `Perkiraan ukuran file: ${estSize.toFixed(1)} MB`;
}

// Dynamically evaluate settings and update warnings
function updateWarnings() {
  const warnings: string[] = [];

  const resSlider = $("resolutionSlider") as HTMLInputElement;
  const resIdx = Number(resSlider.value);
  const targetHeight = RESOLUTIONS[resIdx];

  const bitrateSlider = $("bitrateSlider") as HTMLInputElement;
  const bitrateIdx = Number(bitrateSlider.value);
  const targetBitrate = BITRATES[bitrateIdx];

  const presetEl = $("preset") as HTMLSelectElement | null;
  const targetPreset = presetEl ? presetEl.value : "";
  const isSocial = targetPreset === "shopee" || targetPreset === "tiktok" || targetPreset === "instagram" || targetPreset === "social_all";

  if (typeof targetHeight === "number" && targetHeight > videoHeight) {
    warnings.push("⚠️ <strong>Peringatan Upscale</strong>: Memperbesar resolusi melebihi ukuran asli video menambah ukuran file, bukan detail asli.");
  }

  // 2. Social Media Resolution Warning
  if (isSocial && (targetHeight === "keep" ? videoHeight > 1080 : typeof targetHeight === "number" && targetHeight > 1080)) {
    warnings.push("⚠️ <strong>Rekomendasi Resolusi</strong>: Platform media sosial (Shopee/TikTok/IG) merekomendasikan resolusi maksimal 1080p. Mengunggah resolusi 2K/4K dapat memicu kompresi paksa dari server mereka yang membuat video menjadi pecah/blur.");
  }

  // 3. Social Media Bitrate Warning
  if (isSocial && typeof targetBitrate === "number" && targetBitrate > 15) {
    warnings.push("⚠️ <strong>Rekomendasi Bitrate</strong>: Bitrate sangat tinggi (> 15 Mbps) untuk media sosial dapat menyebabkan ukuran file membengkak dan memicu kompresi agresif dari platform tujuan yang merusak visual.");
  }

  const warnEl = $("upscaleWarning");
  if (warnings.length > 0) {
    warnEl.innerHTML = warnings.map((w) => `<div style="margin-bottom: 0.5rem; last-child { margin-bottom: 0; }">${w}</div>`).join("");
    warnEl.hidden = false;
  } else {
    warnEl.hidden = true;
  }
}

function renderOptions(opts: UploadResp["allowedOptions"], m: Meta) {
  const preset = $("preset") as HTMLSelectElement;
  
  // Filter out GIF from preset list because GIF has its own tab
  const videoPresets = opts.presets.filter((p) => p.id !== "gif");
  preset.innerHTML = videoPresets.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");

  preset.onchange = () => {
    updateWarnings();
  };

  const tabVideo = $("tabVideo");
  const tabGif = $("tabGif");

  tabVideo.onclick = () => {
    currentMode = "video";
    tabVideo.classList.add("active");
    tabGif.classList.remove("active");
    show("videoPanel", true);
    show("presetPillWrapper", true);
    updateEstimatedSize();
    updateWarnings();
  };

  tabGif.onclick = () => {
    currentMode = "gif";
    tabGif.classList.add("active");
    tabVideo.classList.remove("active");
    show("videoPanel", false);
    show("presetPillWrapper", false);
    updateEstimatedSize();
    updateWarnings();
  };

  // Wire Sliders
  const resSlider = $("resolutionSlider") as HTMLInputElement;
  const fpsSlider = $("fpsSlider") as HTMLInputElement;
  const bitrateSlider = $("bitrateSlider") as HTMLInputElement;

  function handleResChange() {
    const idx = Number(resSlider.value);
    $("resolutionDesc").textContent = RES_DESCS[idx] ?? null;
    updateSliderFill(resSlider);
    updateWarnings();
  }
  resSlider.oninput = handleResChange;

  function handleFpsChange() {
    const idx = Number(fpsSlider.value);
    $("fpsDesc").textContent = FPS_DESCS[idx] ?? null;
    updateSliderFill(fpsSlider);
  }
  fpsSlider.oninput = handleFpsChange;

  function handleBitrateChange() {
    const idx = Number(bitrateSlider.value);
    $("bitrateDesc").textContent = BITRATE_DESCS[idx] ?? null;
    updateSliderFill(bitrateSlider);
    updateEstimatedSize();
    updateWarnings();
  }
  bitrateSlider.oninput = handleBitrateChange;

  // Initialize Sliders State
  updateSliderFill(resSlider);
  updateSliderFill(fpsSlider);
  updateSliderFill(bitrateSlider);
  handleResChange();
  handleFpsChange();
  handleBitrateChange();

  show("options");
}

async function convert() {
  show("error", false); show("result", false);
  
  let targetPreset: string;
  let targetResolution: string;
  let targetSharpen = "none";
  let targetFps: string | number = "keep";
  let targetBitrate: string | number = "auto";
  const targetAspectRatio = ($("aspectRatio") as HTMLSelectElement).value;

  if (currentMode === "gif") {
    targetPreset = "gif";
    targetResolution = "480"; // default cap for GIF
  } else {
    targetPreset = ($("preset") as HTMLSelectElement).value;
    
    const resSlider = $("resolutionSlider") as HTMLInputElement;
    const resIdx = Number(resSlider.value);
    const targetResVal = RESOLUTIONS[resIdx] ?? "keep";
    targetResolution = String(targetResVal);

    const fpsSlider = $("fpsSlider") as HTMLInputElement;
    const fpsIdx = Number(fpsSlider.value);
    targetFps = FPSS[fpsIdx] ?? "keep";

    const bitrateSlider = $("bitrateSlider") as HTMLInputElement;
    const bitrateIdx = Number(bitrateSlider.value);
    targetBitrate = BITRATES[bitrateIdx] ?? "auto";

    if (typeof targetResVal === "number" && targetResVal > videoHeight) {
      targetSharpen = "light";
    }
  }

  const res = await fetch("/api/convert", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      uploadId,
      preset: targetPreset,
      resolution: targetResolution,
      aspectRatio: targetAspectRatio,
      sharpen: targetSharpen,
      fps: targetFps,
      bitrateMbps: targetBitrate
    }),
  });
  if (!res.ok) { const j = await res.json().catch(() => ({})); return fail(j.message ?? "Could not start conversion."); }
  const { jobId } = (await res.json()) as { jobId: string };
  listen(jobId);
}

function listen(jobId: string) {
  show("progress"); $("status").textContent = "Starting…";
  const es = new EventSource(`/api/jobs/${jobId}/events`);
  es.onmessage = (ev) => {
    const j = JSON.parse(ev.data) as { state: string; percent: number; position: number | null; error: string | null; download: string | null };
    if (j.state === "queued") $("status").textContent = `Waiting in queue (position ${j.position}).`;
    if (j.state === "processing") { $("status").textContent = `Converting… ${j.percent}%`; ($("fill") as HTMLElement).style.width = `${j.percent}%`; }
    if (j.state === "done") { ($("fill") as HTMLElement).style.width = "100%"; ($("download") as HTMLAnchorElement).href = j.download!; show("progress", false); show("result"); es.close(); }
    if (j.state === "error") { fail(j.error ?? "Conversion failed."); show("progress", false); es.close(); }
  };
  es.onerror = () => { es.close(); };
}

// wiring
const drop = $("drop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer?.files[0]; if (f) void upload(f); });
($("file") as HTMLInputElement).addEventListener("change", (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void upload(f); });
$("convert").addEventListener("click", () => void convert());
$("again").addEventListener("click", () => { show("result", false); show("options"); });

// "Ganti File" button — re-show the drop zone and reset all state
$("changeFile").addEventListener("click", () => {
  show("fileInfo", false);
  show("options", false);
  show("detected", false);
  show("result", false);
  show("progress", false);
  show("error", false);
  show("drop", true);

  // Reset state
  uploadId = "";
  videoDuration = 0;
  videoHeight = 0;
  currentFileName = "";

  // Reset the file input so the same file can be re-selected
  ($("file") as HTMLInputElement).value = "";
});
