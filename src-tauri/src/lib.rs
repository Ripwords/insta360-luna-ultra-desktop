mod headtrack;
mod liveview;
mod local_control;
mod local_http;
mod luna;
mod mcp;
mod webcam;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  use tauri::Manager;
  tauri::Builder::default()
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_http::init())
    .plugin(tauri_plugin_process::init())
    .manage(luna::LunaState::default())
    .manage(liveview::LiveViewState::default())
    .manage(webcam::WebcamState::default())
    .manage(local_control::LocalControlState::default())
    .invoke_handler(tauri::generate_handler![
      luna::luna_connect,
      luna::luna_disconnect,
      luna::luna_status,
      luna::luna_delete_files,
      luna::luna_command,
      luna::luna_transfer_activity,
      liveview::luna_liveview_start,
      liveview::luna_liveview_stop,
      liveview::luna_liveview_stats,
      webcam::luna_webcam_start,
      webcam::luna_webcam_stop,
      webcam::luna_webcam_status,
      headtrack::luna_headtrack_start,
      headtrack::luna_headtrack_stop,
      headtrack::luna_headtrack_status,
      local_control::luna_local_control_start,
      local_control::luna_local_control_stop,
      local_control::luna_local_control_status,
      local_control::luna_local_control_answer,
    ])
    .setup(|app| {
      // Auto-updater (desktop only)
      #[cfg(desktop)]
      app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;

      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app, event| {
      if let tauri::RunEvent::Exit = event {
        // Without this the camera keeps streaming after the app has gone.
        let webcam = app.state::<webcam::WebcamState>();
        let live = app.state::<liveview::LiveViewState>();
        let control = app.state::<local_control::LocalControlState>();
        tauri::async_runtime::block_on(async {
          local_control::shutdown(&control).await;
          webcam::shutdown(&webcam, &live).await;
        });
        headtrack::shutdown();
      }
    });
}
