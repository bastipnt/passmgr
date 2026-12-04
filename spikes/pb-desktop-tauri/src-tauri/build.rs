fn main() {
    // Declared so capabilities can grant them: a remote origin (the signed build) gets no app command unless allowed.
    let commands = &["keychain_set", "keychain_get", "keychain_delete"];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("tauri build");
}
