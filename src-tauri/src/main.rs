#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod packaging;

fn main() {
    tauri::Builder::default()
        .manage(packaging::ScannedPackageRoots::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            packaging::ensure_output_directory,
            packaging::write_binary_file_b64,
            packaging::read_text_file_native,
            packaging::read_pdf_file_native,
            packaging::scan_package_folder,
            packaging::export_monolith_html_native,
            packaging::export_deliverable_zip_native,
            packaging::export_offline_zip_native,
            packaging::export_deliverable_folder_native,
        ])
        .run(tauri::generate_context!())
        .expect("error while running VeloDocs Suite");
}
