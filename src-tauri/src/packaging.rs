use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use flate2::{write::GzEncoder, Compression};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

const EMBEDDED_PAYLOAD_SCRIPT_ID: &str = "velodocs-embedded-payload";

#[derive(Default)]
pub struct ScannedPackageRoots {
    roots: Mutex<HashSet<PathBuf>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteFileResult {
    pub path: String,
    pub bytes_written: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportZipResult {
    pub path: String,
    pub bytes_written: u64,
    pub html_bytes: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeScannedFile {
    pub name: String,
    pub relative_path: String,
    pub source_path: String,
    pub size: u64,
    pub sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_base64: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePdfInput {
    pub name: String,
    pub relative_path: String,
    pub size: Option<u64>,
    pub sha256: Option<String>,
    pub source_path: Option<String>,
    pub base64: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportMonolithHtmlRequest {
    pub output_path: String,
    pub template_html: String,
    pub manifest_json: String,
    pub model_file_name: String,
    pub glb_base64: String,
    pub glb_encoding: Option<String>,
    pub pdfs: Vec<NativePdfInput>,
    pub exported_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportDeliverableZipRequest {
    pub output_path: String,
    pub html_file_name: String,
    pub template_html: String,
    pub manifest_json: String,
    pub html_manifest_json: String,
    pub model_file_name: String,
    pub glb_base64: String,
    pub glb_encoding: Option<String>,
    pub pdfs: Vec<NativePdfInput>,
    pub exported_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeZipEntryInput {
    pub relative_path: String,
    pub source_path: Option<String>,
    pub data_base64: Option<String>,
    pub compress: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOfflineZipRequest {
    pub output_path: String,
    pub entries: Vec<NativeZipEntryInput>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportDeliverableFolderRequest {
    pub output_dir: String,
    pub html_file_name: String,
    pub template_html: String,
    pub manifest_json: String,
    pub html_manifest_json: String,
    pub model_file_name: String,
    pub glb_base64: String,
    pub glb_encoding: Option<String>,
    pub pdfs: Vec<NativePdfInput>,
    pub exported_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFolderResult {
    pub output_dir: String,
    pub files_written: usize,
    pub html_bytes: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbeddedPdfEntryJson {
    name: String,
    relative_path: String,
    size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    sha256: Option<String>,
    base64: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbeddedMonolithPayloadJson {
    version: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    manifest: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    manifest_gzip_base64: Option<String>,
    model_file_name: String,
    model_glb_base64: String,
    model_glb_encoding: String,
    embedded_pdfs: Vec<EmbeddedPdfEntryJson>,
    exported_at: String,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(digest.len() * 2);
    for b in digest {
        let _ = write!(hex, "{b:02x}");
    }
    hex
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path)
        .map_err(|e| format!("Gagal membuka file '{}' untuk verifikasi: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0; 64 * 1024];
    loop {
        let bytes_read = file
            .read(&mut buffer)
            .map_err(|e| format!("Gagal membaca file '{}' untuk verifikasi: {e}", path.display()))?;
        if bytes_read == 0 {
            break;
        }
        hasher.update(&buffer[..bytes_read]);
    }

    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(hex, "{byte:02x}");
    }
    Ok(hex)
}

fn gzip_compress(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::new(6));
    encoder
        .write_all(bytes)
        .map_err(|e| format!("Gagal kompresi gzip: {e}"))?;
    encoder
        .finish()
        .map_err(|e| format!("Gagal menyelesaikan kompresi gzip: {e}"))
}

fn ensure_parent_dir(file_path: &Path) -> Result<(), String> {
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Gagal membuat direktori tujuan '{}': {e}",
                    parent.display()
                )
            })?;
        }
    }
    Ok(())
}

fn normalize_zip_entry_path(raw: &str) -> String {
    raw.replace('\\', "/")
        .split('/')
        .filter(|seg| !seg.is_empty() && *seg != "." && *seg != "..")
        .collect::<Vec<_>>()
        .join("/")
}

fn escape_closing_script_tag(input: &str) -> String {
    let bytes = input.as_bytes();
    let needle = b"</script";
    let mut out = String::with_capacity(input.len());
    let mut last = 0;
    let mut i = 0;
    while i + needle.len() <= bytes.len() {
        if bytes[i..i + needle.len()].eq_ignore_ascii_case(needle) {
            out.push_str(&input[last..i]);
            out.push_str("<\\/");
            out.push_str(&input[i + 2..i + needle.len()]);
            i += needle.len();
            last = i;
        } else {
            i += 1;
        }
    }
    out.push_str(&input[last..]);
    out
}

fn resolve_pdf_bytes_and_b64(pdf: &NativePdfInput) -> Result<(Vec<u8>, String, String), String> {
    if let Some(src) = pdf.source_path.as_deref() {
        if !src.trim().is_empty() {
            let bytes = fs::read(src)
                .map_err(|e| format!("Gagal membaca file PDF '{}': {e}", src))?;
            let hash = pdf
                .sha256
                .clone()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| sha256_hex(&bytes));
            let b64 = BASE64_STANDARD.encode(&bytes);
            return Ok((bytes, b64, hash));
        }
    }

    if let Some(b64) = pdf.base64.as_deref() {
        let bytes = BASE64_STANDARD
            .decode(b64)
            .map_err(|e| format!("Gagal mendekode base64 PDF '{}': {e}", pdf.name))?;
        let hash = pdf
            .sha256
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| sha256_hex(&bytes));
        return Ok((bytes, b64.to_string(), hash));
    }

    Err(format!(
        "Sumber byte atau path disk untuk PDF '{}' tidak tersedia.",
        pdf.name
    ))
}

fn build_monolith_html_internal(
    template_html: &str,
    manifest_json: &str,
    model_file_name: &str,
    glb_base64: &str,
    glb_encoding: Option<&str>,
    pdfs: &[NativePdfInput],
    exported_at: &str,
) -> Result<(String, Vec<(String, Vec<u8>)>), String> {
    let manifest_val: serde_json::Value = serde_json::from_str(manifest_json)
        .map_err(|e| format!("Format JSON manifest tidak valid: {e}"))?;

    let (final_glb_b64, final_glb_enc) = match glb_encoding {
        Some("gzip") => (glb_base64.to_string(), "gzip".to_string()),
        _ => {
            let raw_glb = BASE64_STANDARD
                .decode(glb_base64)
                .map_err(|e| format!("Gagal mendekode GLB base64: {e}"))?;
            match gzip_compress(&raw_glb) {
                Ok(gz) if !gz.is_empty() && gz.len() < raw_glb.len() => {
                    (BASE64_STANDARD.encode(&gz), "gzip".to_string())
                }
                _ => (glb_base64.to_string(), "raw".to_string()),
            }
        }
    };

    let mut embedded_pdfs = Vec::with_capacity(pdfs.len());
    let mut raw_pdfs_for_bundle = Vec::with_capacity(pdfs.len());

    for pdf in pdfs {
        let (raw_bytes, b64, hash) = resolve_pdf_bytes_and_b64(pdf)?;
        let rel_path = if pdf.relative_path.trim().is_empty() {
            pdf.name.clone()
        } else {
            pdf.relative_path.clone()
        };
        let size = pdf.size.unwrap_or(raw_bytes.len() as u64);
        embedded_pdfs.push(EmbeddedPdfEntryJson {
            name: pdf.name.clone(),
            relative_path: rel_path.clone(),
            size,
            sha256: Some(hash),
            base64: b64,
        });
        raw_pdfs_for_bundle.push((rel_path, raw_bytes));
    }

    let (manifest_opt, manifest_gzip_b64) = if manifest_json.len() > 4096 {
        match gzip_compress(manifest_json.as_bytes()) {
            Ok(gz) => {
                let b64 = BASE64_STANDARD.encode(&gz);
                if b64.len() + 24 < manifest_json.len() {
                    (None, Some(b64))
                } else {
                    (Some(manifest_val), None)
                }
            }
            Err(_) => (Some(manifest_val), None),
        }
    } else {
        (Some(manifest_val), None)
    };

    let payload = EmbeddedMonolithPayloadJson {
        version: "1.0.0",
        manifest: manifest_opt,
        manifest_gzip_base64: manifest_gzip_b64,
        model_file_name: model_file_name.to_string(),
        model_glb_base64: final_glb_b64,
        model_glb_encoding: final_glb_enc,
        embedded_pdfs,
        exported_at: exported_at.to_string(),
    };

    let serialized_payload = serde_json::to_string(&payload)
        .map_err(|e| format!("Gagal serialisasi payload HTML: {e}"))?;

    let safe_json = escape_closing_script_tag(&serialized_payload);
    let payload_script_tag = format!(
        "<script id=\"{}\" type=\"application/json\">{}</script>",
        EMBEDDED_PAYLOAD_SCRIPT_ID, safe_json
    );

    let marker = "<!--VELODOCS_EMBEDDED_PAYLOAD-->";
    let html = if let Some(idx) = template_html.find(marker) {
        let mut out =
            String::with_capacity(template_html.len() + payload_script_tag.len());
        out.push_str(&template_html[..idx]);
        out.push_str(&payload_script_tag);
        out.push_str(&template_html[idx + marker.len()..]);
        out
    } else if let Some(body_idx) = template_html.rfind("</body>") {
        let mut out =
            String::with_capacity(template_html.len() + payload_script_tag.len() + 2);
        out.push_str(&template_html[..body_idx]);
        out.push_str(&payload_script_tag);
        out.push('\n');
        out.push_str(&template_html[body_idx..]);
        out
    } else {
        format!("{template_html}\n{payload_script_tag}")
    };

    Ok((html, raw_pdfs_for_bundle))
}

fn is_relevant_package_file(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".ifc")
        || lower.ends_with(".pdf")
        || lower.ends_with(".json")
        || lower.ends_with(".zip")
        || lower.ends_with(".glb")
        || lower.ends_with(".gltf")
}

fn collect_folder_recursive(
    root: &Path,
    dir: &Path,
    out: &mut Vec<NativeScannedFile>,
) -> Result<(), String> {
    let entries = fs::read_dir(dir)
        .map_err(|e| format!("Gagal membaca direktori '{}': {e}", dir.display()))?;

    for entry in entries {
        let entry = match entry {
            Ok(v) => v,
            Err(_) => continue,
        };
        let path = entry.path();
        if path.is_dir() {
            let dir_name = entry.file_name().to_string_lossy().to_string();
            if dir_name.starts_with('.') || dir_name.eq_ignore_ascii_case("node_modules") {
                continue;
            }
            collect_folder_recursive(root, &path, out)?;
        } else if path.is_file() {
            let file_name = entry.file_name().to_string_lossy().to_string();
            if !is_relevant_package_file(&file_name) {
                continue;
            }
            let rel_path = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            let is_pdf = file_name.to_ascii_lowercase().ends_with(".pdf");
            let metadata = match fs::metadata(&path) {
                Ok(metadata) => metadata,
                Err(_) => continue,
            };
            let (size, sha256, data_base64) = if is_pdf {
                (metadata.len(), Some(sha256_file(&path)?), None)
            } else {
                let bytes = match fs::read(&path) {
                    Ok(bytes) => bytes,
                    Err(_) => continue,
                };
                (
                    bytes.len() as u64,
                    None,
                    Some(BASE64_STANDARD.encode(&bytes)),
                )
            };
            out.push(NativeScannedFile {
                name: file_name,
                relative_path: rel_path,
                source_path: path.to_string_lossy().to_string(),
                size,
                sha256,
                data_base64,
            });
        }
    }

    Ok(())
}

#[tauri::command]
pub fn ensure_output_directory(dir_path: String) -> Result<String, String> {
    let trimmed = dir_path.trim();
    if trimmed.is_empty() {
        return Err("Path direktori tujuan kosong.".to_string());
    }
    let path = PathBuf::from(trimmed);
    fs::create_dir_all(&path)
        .map_err(|e| format!("Gagal membuat direktori output '{}': {e}", path.display()))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn write_binary_file_b64(path: String, data_base64: String) -> Result<WriteFileResult, String> {
    let target = PathBuf::from(path.trim());
    if target.as_os_str().is_empty() {
        return Err("Path file tujuan kosong.".to_string());
    }
    ensure_parent_dir(&target)?;
    let bytes = BASE64_STANDARD
        .decode(&data_base64)
        .map_err(|e| format!("Gagal mendekode data biner: {e}"))?;
    let file = File::create(&target)
        .map_err(|e| format!("Gagal membuat file '{}': {e}", target.display()))?;
    let mut writer = BufWriter::new(file);
    writer
        .write_all(&bytes)
        .map_err(|e| format!("Gagal menulis file '{}': {e}", target.display()))?;
    writer
        .flush()
        .map_err(|e| format!("Gagal menyimpan buffer file '{}': {e}", target.display()))?;
    Ok(WriteFileResult {
        path: target.to_string_lossy().to_string(),
        bytes_written: bytes.len() as u64,
    })
}

#[tauri::command]
pub fn read_text_file_native(path: String) -> Result<String, String> {
    let target = PathBuf::from(path.trim());
    if target.as_os_str().is_empty() {
        return Err("Path file sumber kosong.".to_string());
    }
    fs::read_to_string(&target)
        .map_err(|e| format!("Gagal membaca file '{}': {e}", target.display()))
}

#[tauri::command]
pub fn read_pdf_file_native(
    path: String,
    scanned_roots: tauri::State<'_, ScannedPackageRoots>,
) -> Result<tauri::ipc::Response, String> {
    let target = fs::canonicalize(PathBuf::from(path.trim()))
        .map_err(|e| format!("Gagal menemukan file PDF '{}': {e}", path.trim()))?;
    if !target
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
    {
        return Err("File yang diminta bukan dokumen PDF.".to_string());
    }
    let is_scanned_path = scanned_roots
        .roots
        .lock()
        .map_err(|_| "Status folder paket tidak dapat dibaca.".to_string())?
        .iter()
        .any(|root| target.starts_with(root));
    if !is_scanned_path {
        return Err("File PDF berada di luar folder paket yang telah dipindai.".to_string());
    }
    let bytes = fs::read(&target)
        .map_err(|e| format!("Gagal membaca file PDF '{}': {e}", target.display()))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn scan_package_folder(
    root_dir: String,
    scanned_roots: tauri::State<'_, ScannedPackageRoots>,
) -> Result<Vec<NativeScannedFile>, String> {
    let root = fs::canonicalize(PathBuf::from(root_dir.trim()))
        .map_err(|e| format!("Folder '{}' tidak dapat dibuka: {e}", root_dir.trim()))?;
    if !root.is_dir() {
        return Err(format!("Folder '{}' tidak ditemukan.", root.display()));
    }
    let mut files = Vec::new();
    collect_folder_recursive(&root, &root, &mut files)?;
    files.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    scanned_roots
        .roots
        .lock()
        .map_err(|_| "Status folder paket tidak dapat disimpan.".to_string())?
        .insert(root);
    Ok(files)
}

#[tauri::command]
pub fn export_monolith_html_native(
    req: ExportMonolithHtmlRequest,
) -> Result<WriteFileResult, String> {
    let target = PathBuf::from(req.output_path.trim());
    if target.as_os_str().is_empty() {
        return Err("Path tujuan file HTML kosong.".to_string());
    }
    ensure_parent_dir(&target)?;

    let (html_string, _) = build_monolith_html_internal(
        &req.template_html,
        &req.manifest_json,
        &req.model_file_name,
        &req.glb_base64,
        req.glb_encoding.as_deref(),
        &req.pdfs,
        &req.exported_at,
    )?;

    let html_bytes = html_string.as_bytes();
    let file = File::create(&target)
        .map_err(|e| format!("Gagal membuat file HTML '{}': {e}", target.display()))?;
    let mut writer = BufWriter::new(file);
    writer
        .write_all(html_bytes)
        .map_err(|e| format!("Gagal menulis file HTML '{}': {e}", target.display()))?;
    writer
        .flush()
        .map_err(|e| format!("Gagal menyimpan file HTML '{}': {e}", target.display()))?;

    Ok(WriteFileResult {
        path: target.to_string_lossy().to_string(),
        bytes_written: html_bytes.len() as u64,
    })
}

#[tauri::command]
pub fn export_deliverable_zip_native(
    req: ExportDeliverableZipRequest,
) -> Result<ExportZipResult, String> {
    let target = PathBuf::from(req.output_path.trim());
    if target.as_os_str().is_empty() {
        return Err("Path tujuan file ZIP kosong.".to_string());
    }
    ensure_parent_dir(&target)?;

    let (html_string, raw_pdfs) = build_monolith_html_internal(
        &req.template_html,
        &req.html_manifest_json,
        &req.model_file_name,
        &req.glb_base64,
        req.glb_encoding.as_deref(),
        &req.pdfs,
        &req.exported_at,
    )?;
    let html_len = html_string.len() as u64;

    let file = File::create(&target)
        .map_err(|e| format!("Gagal membuat file ZIP '{}': {e}", target.display()))?;
    let mut zip = ZipWriter::new(BufWriter::new(file));

    let deflate_opts = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .compression_level(Some(6));
    let store_opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

    let mut seen_entries = HashSet::new();

    let html_entry = normalize_zip_entry_path(&req.html_file_name);
    zip.start_file(&html_entry, deflate_opts)
        .map_err(|e| format!("Gagal menulis entri HTML ke ZIP: {e}"))?;
    zip.write_all(html_string.as_bytes())
        .map_err(|e| format!("Gagal menulis byte HTML ke ZIP: {e}"))?;
    seen_entries.insert(html_entry.to_ascii_lowercase());

    let manifest_entry = "manifest.json".to_string();
    zip.start_file(&manifest_entry, deflate_opts)
        .map_err(|e| format!("Gagal menulis entri manifest.json ke ZIP: {e}"))?;
    zip.write_all(req.manifest_json.as_bytes())
        .map_err(|e| format!("Gagal menulis byte manifest.json ke ZIP: {e}"))?;
    seen_entries.insert(manifest_entry);

    for (rel_path, pdf_bytes) in raw_pdfs {
        let entry_name = normalize_zip_entry_path(&rel_path);
        if entry_name.is_empty() || !seen_entries.insert(entry_name.to_ascii_lowercase()) {
            continue;
        }
        zip.start_file(&entry_name, store_opts)
            .map_err(|e| format!("Gagal menambahkan PDF '{}' ke ZIP: {e}", entry_name))?;
        zip.write_all(&pdf_bytes)
            .map_err(|e| format!("Gagal menulis PDF '{}' ke ZIP: {e}", entry_name))?;
    }

    let writer = zip
        .finish()
        .map_err(|e| format!("Gagal menyelesaikan arsip ZIP: {e}"))?;
    writer
        .into_inner()
        .map_err(|e| format!("Gagal flush ZIP ke disk: {e}"))?
        .sync_all()
        .map_err(|e| {
            format!(
                "Gagal menyinkronkan ZIP '{}' ke disk: {e}",
                target.display()
            )
        })?;

    let bytes_written = fs::metadata(&target)
        .map_err(|e| format!("Gagal memeriksa ukuran ZIP '{}': {e}", target.display()))?
        .len();
    Ok(ExportZipResult {
        path: target.to_string_lossy().to_string(),
        bytes_written,
        html_bytes: html_len,
    })
}

#[tauri::command]
pub fn export_offline_zip_native(req: ExportOfflineZipRequest) -> Result<WriteFileResult, String> {
    let target = PathBuf::from(req.output_path.trim());
    if target.as_os_str().is_empty() {
        return Err("Path tujuan file ZIP offline kosong.".to_string());
    }
    ensure_parent_dir(&target)?;

    let file = File::create(&target)
        .map_err(|e| format!("Gagal membuat file ZIP '{}': {e}", target.display()))?;
    let mut zip = ZipWriter::new(BufWriter::new(file));

    let deflate_opts = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .compression_level(Some(6));
    let store_opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

    let mut seen = HashSet::new();

    for entry in req.entries {
        let entry_name = normalize_zip_entry_path(&entry.relative_path);
        if entry_name.is_empty() || !seen.insert(entry_name.to_ascii_lowercase()) {
            continue;
        }
        let bytes = if let Some(src) = entry.source_path.as_deref().filter(|s| !s.trim().is_empty()) {
            fs::read(src).map_err(|e| format!("Gagal membaca '{}': {e}", src))?
        } else if let Some(b64) = entry.data_base64.as_deref() {
            BASE64_STANDARD
                .decode(b64)
                .map_err(|e| format!("Gagal decode base64 '{}': {e}", entry_name))?
        } else {
            continue;
        };

        let is_already_compressed = entry_name.to_ascii_lowercase().ends_with(".pdf")
            || entry_name.to_ascii_lowercase().ends_with(".zip");
        let opts = if entry.compress == Some(false) || is_already_compressed {
            store_opts
        } else {
            deflate_opts
        };

        zip.start_file(&entry_name, opts)
            .map_err(|e| format!("Gagal menambah '{}' ke ZIP: {e}", entry_name))?;
        zip.write_all(&bytes)
            .map_err(|e| format!("Gagal menulis '{}' ke ZIP: {e}", entry_name))?;
    }

    let writer = zip
        .finish()
        .map_err(|e| format!("Gagal menyelesaikan arsip ZIP offline: {e}"))?;
    writer
        .into_inner()
        .map_err(|e| format!("Gagal flush ZIP offline ke disk: {e}"))?
        .sync_all()
        .map_err(|e| {
            format!(
                "Gagal menyinkronkan ZIP offline '{}' ke disk: {e}",
                target.display()
            )
        })?;

    let bytes_written = fs::metadata(&target)
        .map_err(|e| format!("Gagal memeriksa ukuran ZIP offline '{}': {e}", target.display()))?
        .len();
    Ok(WriteFileResult {
        path: target.to_string_lossy().to_string(),
        bytes_written,
    })
}

#[tauri::command]
pub fn export_deliverable_folder_native(
    req: ExportDeliverableFolderRequest,
) -> Result<ExportFolderResult, String> {
    let out_dir = PathBuf::from(req.output_dir.trim());
    if out_dir.as_os_str().is_empty() {
        return Err("Path folder output kosong.".to_string());
    }
    fs::create_dir_all(&out_dir)
        .map_err(|e| format!("Gagal membuat folder output '{}': {e}", out_dir.display()))?;

    let (html_string, raw_pdfs) = build_monolith_html_internal(
        &req.template_html,
        &req.html_manifest_json,
        &req.model_file_name,
        &req.glb_base64,
        req.glb_encoding.as_deref(),
        &req.pdfs,
        &req.exported_at,
    )?;

    let mut files_written = 0usize;

    let html_rel = normalize_zip_entry_path(&req.html_file_name);
    let html_path = out_dir.join(&html_rel);
    ensure_parent_dir(&html_path)?;
    fs::write(&html_path, html_string.as_bytes())
        .map_err(|e| format!("Gagal menulis HTML '{}': {e}", html_path.display()))?;
    files_written += 1;

    let manifest_path = out_dir.join("manifest.json");
    fs::write(&manifest_path, req.manifest_json.as_bytes())
        .map_err(|e| format!("Gagal menulis manifest.json '{}': {e}", manifest_path.display()))?;
    files_written += 1;

    for (rel_path, pdf_bytes) in raw_pdfs {
        let clean_rel = normalize_zip_entry_path(&rel_path);
        if clean_rel.is_empty() {
            continue;
        }
        let dest = out_dir.join(&clean_rel);
        ensure_parent_dir(&dest)?;
        fs::write(&dest, &pdf_bytes)
            .map_err(|e| format!("Gagal menulis PDF '{}': {e}", dest.display()))?;
        files_written += 1;
    }

    Ok(ExportFolderResult {
        output_dir: out_dir.to_string_lossy().to_string(),
        files_written,
        html_bytes: html_string.len() as u64,
    })
}
