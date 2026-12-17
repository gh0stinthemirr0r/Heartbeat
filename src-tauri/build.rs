// Embeds the application manifest.
//
// Release builds request `requireAdministrator`: elevation matters because an
// elevated process can synthesize input (F15 / cursor nudge) even when another
// elevated window has focus, and SetThreadExecutionState is honored regardless
// of the foreground session state.
//
// Debug builds request `asInvoker` so `tauri dev` works: cargo launches the
// app with CreateProcess, which cannot spawn elevation-required exes
// (os error 740). Dev sessions therefore run on a standard token — the HUD's
// UAC chip reports this honestly — while `tauri build` artifacts still demand
// admin.
const APP_MANIFEST_TEMPLATE: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity type="win32" name="com.devops.heartbeat" version="2.0.0.0"/>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="__EXEC_LEVEL__" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <!-- Windows 10 / 11 -->
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
      <!-- Windows 8.1 -->
      <supportedOS Id="{1f676c76-80e1-4239-95bb-83d0f6d0da78}"/>
    </application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
    </windowsSettings>
  </application>
  <dependency>
    <dependentAssembly>
      <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/>
    </dependentAssembly>
  </dependency>
</assembly>"#;

fn main() {
    // Cargo sets DEBUG=true for dev-profile builds, false for release.
    let is_debug = std::env::var("DEBUG").as_deref() == Ok("true");
    let level = if is_debug {
        "asInvoker"
    } else {
        "requireAdministrator"
    };
    let app_manifest = APP_MANIFEST_TEMPLATE.replace("__EXEC_LEVEL__", level);

    tauri_build::try_build(
        tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new().app_manifest(app_manifest)),
    )
    .expect("failed to run tauri-build");
}
