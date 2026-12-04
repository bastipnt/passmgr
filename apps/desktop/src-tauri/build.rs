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
    // Read by src/updates.rs with option_env!: a build with only one of them could never update.
    let updater_env = ["PASSMGR_UPDATER_ENDPOINT", "PASSMGR_UPDATER_PUBKEY"];
    let set = updater_env.map(|name| {
        println!("cargo:rerun-if-env-changed={name}");
        std::env::var(name).is_ok_and(|value| !value.trim().is_empty())
    });
    assert!(set[0] == set[1], "set both {updater_env:?} or neither");
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("tauri build");
}
