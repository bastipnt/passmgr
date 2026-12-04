fn main() {
    // An app command is callable from the web content only when a capability grants it (capabilities/main.json).
    let commands = &[
        "session_store",
        "session_load",
        "session_clear",
        "db_query",
        "db_exists",
        "db_close",
        "db_delete",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("tauri build");
}
