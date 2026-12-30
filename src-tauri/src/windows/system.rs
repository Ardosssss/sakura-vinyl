//! Hardware- und Energiestatus für die automatische Qualitätswahl.
use crate::error::Result;
use serde::Serialize;
use windows::Win32::{
    Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE},
    System::{
        Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
        SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
    },
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Gpu {
    name: String,
    dedicated_mb: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hardware {
    gpus: Vec<Gpu>,
    cpu_threads: usize,
    memory_mb: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Power {
    on_battery: bool,
    battery_saver: bool,
    percent: Option<u8>,
}

#[tauri::command]
pub fn system_hardware() -> Result<Hardware> {
    let mut gpus = Vec::new();
    // SAFETY: reine Abfragen; alle Zeiger zeigen auf lokale, initialisierte Strukturen.
    let memory_mb = unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
        let mut i = 0;
        while let Ok(adapter) = factory.EnumAdapters1(i) {
            let d = adapter.GetDesc1()?;
            if d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 == 0 {
                let len = d.Description.iter().position(|&c| c == 0).unwrap_or(d.Description.len());
                gpus.push(Gpu {
                    name: String::from_utf16_lossy(&d.Description[..len]),
                    dedicated_mb: (d.DedicatedVideoMemory / (1024 * 1024)) as u64,
                });
            }
            i += 1;
        }
        let mut m = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        GlobalMemoryStatusEx(&mut m)?;
        m.ullTotalPhys / (1024 * 1024)
    };
    Ok(Hardware { gpus, cpu_threads: std::thread::available_parallelism().map_or(4, usize::from), memory_mb })
}

#[tauri::command]
pub fn system_power() -> Result<Power> {
    let mut s = SYSTEM_POWER_STATUS::default();
    // SAFETY: `s` ist eine gültige, beschreibbare Struktur.
    unsafe { GetSystemPowerStatus(&mut s)? };
    Ok(Power {
        on_battery: s.ACLineStatus == 0,
        battery_saver: s.SystemStatusFlag == 1,
        percent: (s.BatteryLifePercent <= 100).then_some(s.BatteryLifePercent),
    })
}
