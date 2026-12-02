import { getStoredAccountSession } from "./account-session.js";
const MAX_FILES = 1000;
const MAX_UNCOMPRESSED = 13 * 1024 * 1024;

function findEndOfCentralDirectory(bytes) {
  const view = new DataView(bytes);
  const start = Math.max(0, bytes.byteLength - 65557);
  for (let i = bytes.byteLength - 22; i >= start; i--) {
    if (view.getUint32(i, true) === 0x06054b50) return i;
  }
  throw new Error("This ZIP file is incomplete or invalid.");
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("ZIP extraction is not supported by this browser. Please update Chrome and try again.");
  }
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new Error("A file inside this ZIP could not be extracted. Please create a standard ZIP archive and try again.");
  }
}

function toBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function contentType(path) {
  const ext = path.split(".").pop().toLowerCase();
  return ({
    html:"text/html", htm:"text/html", css:"text/css", js:"text/javascript",
    mjs:"text/javascript", json:"application/json", svg:"image/svg+xml",
    png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", webp:"image/webp",
    gif:"image/gif", ico:"image/x-icon", avif:"image/avif", pdf:"application/pdf",
    txt:"text/plain", xml:"application/xml", woff:"font/woff", woff2:"font/woff2",
    ttf:"font/ttf", otf:"font/otf", mp4:"video/mp4", webm:"video/webm",
    mp3:"audio/mpeg", wav:"audio/wav"
  })[ext] || "application/octet-stream";
}

async function extractZip(file) {
  if (file.size > MAX_UNCOMPRESSED) {
    throw new Error("Please keep the ZIP file under 13 MB. Optimise large images and videos before uploading.");
  }
  const bytes = await file.arrayBuffer();
  const view = new DataView(bytes);
  const eocd = findEndOfCentralDirectory(bytes);
  const disk = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const entries = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (disk || centralDisk || entries > MAX_FILES || centralOffset + centralSize > bytes.byteLength) {
    throw new Error("This ZIP uses an unsupported layout or contains too many files.");
  }
  const decoder = new TextDecoder("utf-8");
  const extracted = [];
  let total = 0;
  let cursor = centralOffset;
  for (let index = 0; index < entries; index++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error("The ZIP file's directory is damaged.");
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const nameBytes = new Uint8Array(bytes, cursor + 46, nameLength);
    let path = decoder.decode(nameBytes).replace(/\\/g, "/");
    cursor += 46 + nameLength + extraLength + commentLength;
    if (!path || path.endsWith("/")) continue;
    if ((flags & 1) || (flags & 0x40)) throw new Error("Password-protected ZIP files are not supported.");
    if (path.startsWith("/") || path.split("/").some(part => part === ".." || part === ".")) {
      throw new Error("The ZIP contains an unsafe file path.");
    }
    if (path.startsWith("__MACOSX/") || path.endsWith("/.DS_Store") || path === ".DS_Store") continue;
    total += uncompressedSize;
    if (total > MAX_UNCOMPRESSED) throw new Error("The extracted website is larger than 13 MB. Please optimise it and try again.");
    if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("A ZIP file entry is damaged.");
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = new Uint8Array(bytes, dataStart, compressedSize);
    let output;
    if (method === 0) output = compressed.slice();
    else if (method === 8) output = await inflateRaw(compressed);
    else throw new Error("This ZIP uses an unsupported compression method.");
    if (output.byteLength !== uncompressedSize) throw new Error("A ZIP file could not be extracted completely.");
    extracted.push({ path, bytes: output });
    if (extracted.length > MAX_FILES) throw new Error("Your website contains more than 1,000 files.");
  }
  if (!extracted.length) throw new Error("No website files were found inside the ZIP.");
  const firstSegments = extracted.map(item => item.path.split("/")[0]);
  if (firstSegments.every(segment => segment === firstSegments[0]) &&
      extracted.every(item => item.path.includes("/"))) {
    const prefix = firstSegments[0] + "/";
    for (const item of extracted) item.path = item.path.slice(prefix.length);
  }
  if (!extracted.some(item => item.path.toLowerCase() === "index.html")) {
    throw new Error("Your ZIP must contain index.html at its top level. Zip the contents of your website folder, not the folder itself.");
  }
  return extracted.map(item => ({
    path: item.path,
    content: toBase64(item.bytes),
    content_type: contentType(item.path)
  }));
}

function showMessage(message, isError = false) {
  const target = document.getElementById("auth-message");
  if (!target) return;
  target.textContent = message;
  target.className = "auth-message show" + (isError ? " error" : " success");
}

async function publishZip(domain, button, input) {
  const file = input.files?.[0];
  if (!file) return;
  const original = button.textContent;
  button.disabled = true;
  input.disabled = true;
  try {
    if (!/\.zip$/i.test(file.name)) throw new Error("Choose a .zip file containing your website.");
    button.textContent = "Extracting ZIP…";
    const files = await extractZip(file);
    button.textContent = "Publishing " + files.length + " files…";
    const session = await getStoredAccountSession();
    const token = session?.access_token;
    if (!token) throw new Error("Your sign-in session has expired. Please sign in again.");
    const response = await fetch("/api/domains/deploy", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ domain_id: domain.id, files })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) throw new Error(result.error || "Your website could not be published.");
    const status = document.createElement("p");
    status.className = "dash-status";
    status.textContent = "Published successfully · " + result.files + " files";
    const old = button.closest(".member-publish-wrap")?.querySelector(".member-publish-result");
    if (old) old.remove();
    status.classList.add("member-publish-result");
    button.closest(".member-publish-wrap")?.append(status);
    showMessage("Your website is live: " + result.hostname);
    button.textContent = "✓ Published";
    const card = button.closest("article");
    if (card) card.dataset.domainStatus = "active";
    const countdown = card?.querySelector("button[aria-live='polite']");
    if (countdown) countdown.textContent = "Website published · hosting is active";
    if (card && !card.querySelector("[data-visit-published-site]")) {
      const link = document.createElement("a");
      link.href = result.deployment_url || "https://" + result.hostname;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.dataset.visitPublishedSite = "1";
      link.textContent = "↗  Visit live website";
      link.style.cssText = "display:flex;align-items:center;justify-content:center;margin-top:9px;padding:10px 13px;border:1px solid #2878ff;border-radius:10px;background:linear-gradient(110deg,#1765df,#168fc4);color:#fff;text-decoration:none;font:600 13px 'Space Grotesk',sans-serif";
      card.append(link);
    }
    window.dispatchEvent(new CustomEvent("devpages:website-published", { detail: { hostname: result.hostname } }));
  } catch (error) {
    showMessage(error.message || "Website publishing failed.", true);
    button.textContent = original;
  } finally {
    button.disabled = false;
    input.disabled = false;
    input.value = "";
  }
}

function attachPublisher(card) {
  if (card.dataset.publisherAttached === "1" || !card.dataset.domainId || card.dataset.domainDeleted === "1") return;
  card.dataset.publisherAttached = "1";
  const domain = { id: card.dataset.domainId, status: card.dataset.domainStatus };
  const wrap = document.createElement("div");
  wrap.className = "member-publish-wrap";
  wrap.style.cssText = "display:grid;gap:8px;margin-top:12px";
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".zip,application/zip";
  input.hidden = true;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "auth-submit";
  button.style.cssText = "width:100%;margin:0";
  const canPublish = ["active","provisioning"].includes(domain.status);
  button.textContent = canPublish ? "↑ Upload ZIP & publish website" : "Complete setup before publishing";
  button.disabled = !canPublish;
  if (canPublish) {
    button.addEventListener("click", () => input.click());
    input.addEventListener("change", () => publishZip(domain, button, input));
  }
  wrap.append(button, input);
  card.append(wrap);
}

function scan() {
  document.querySelectorAll("#domain-list article[data-domain-id]").forEach(attachPublisher);
}

const list = document.getElementById("domain-list");
if (list) {
  new MutationObserver(scan).observe(list, { childList: true, subtree: true });
  scan();
}
