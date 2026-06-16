interface Meta { width: number; height: number; durationSec: number; sizeBytes: number; container: string; videoCodec: string; }
interface Preset { id: string; label: string; }
interface UploadResp { uploadId: string; metadata: Meta; allowedOptions: { presets: Preset[]; resolutions: number[] }; }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let uploadId = "";

function show(id: string, on = true) { ($(id) as HTMLElement).hidden = !on; }
function fail(msg: string) { const e = $("error"); e.textContent = msg; e.hidden = false; }

async function upload(file: File) {
  show("error", false);
  if (file.size > 200 * 1024 * 1024) return fail("That file is larger than 200 MB.");
  const body = new FormData(); body.append("file", file);
  const res = await fetch("/api/upload", { method: "POST", body });
  if (!res.ok) { const j = await res.json().catch(() => ({})); return fail(j.message ?? "Upload failed."); }
  const data = (await res.json()) as UploadResp;
  uploadId = data.uploadId;
  renderDetected(data.metadata);
  renderOptions(data.allowedOptions, data.metadata);
}

function renderDetected(m: Meta) {
  $("detected").innerHTML =
    `<strong>Detected:</strong> ${m.width}×${m.height}, ${m.durationSec.toFixed(1)}s, ` +
    `${(m.sizeBytes / 1048576).toFixed(1)} MB <span class="muted">(${m.videoCodec}, ${m.container})</span>`;
  show("detected");
}

function renderOptions(opts: UploadResp["allowedOptions"], m: Meta) {
  const preset = $("preset") as HTMLSelectElement;
  preset.innerHTML = opts.presets.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
  const res = $("resolution") as HTMLSelectElement;
  const keep = `<option value="keep">Keep (${m.height}p, same as source)</option>`;
  res.innerHTML = keep + opts.resolutions.map((r) => `<option value="${r}">${r}p</option>`).join("");
  res.onchange = () => show("upscaleWarning", res.value !== "keep" && Number(res.value) > m.height);
  show("options");
}

async function convert() {
  show("error", false); show("result", false);
  const preset = ($("preset") as HTMLSelectElement).value;
  const resolution = ($("resolution") as HTMLSelectElement).value;
  const res = await fetch("/api/convert", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ uploadId, preset, resolution }),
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
