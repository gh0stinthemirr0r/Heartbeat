// Every desktop build is a Windows GUI application, including local builds.
// Windows therefore does not allocate a companion console at launch or elevation.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

fn main() {
    heartbeat_lib::run();
}
