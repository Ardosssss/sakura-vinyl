//! Hardware- und Energiestatus für die automatische Qualitätswahl, gelesen aus /sys und /proc.
use crate::error::Result;
use serde::Serialize;
use std::{collections::BTreeSet, fs, path::Path};

/// Ersatzwert für eine Grafikkarte mit eigenem Speicher, dessen Grösse sich nicht lesen lässt. `detect` in
/// src/scene/quality.ts stuft damit «balanced» ein: nie «eco», aber auch nicht ungeprüft «high» (ab 5500).
const UNKNOWN_DEDICATED_MB: u64 = 4096;

/// Ohne Resizable BAR zeigt eine Karte nur ein Fenster dieser Grösse; das sagt nichts über ihren Speicher.
const SMALL_BAR_MB: u64 = 256;

const INTEL: u16 = 0x8086;
const NVIDIA: u16 = 0x10de;
const AMD: u16 = 0x1002;

/// Anzeigegeräte virtueller Maschinen (virtio, QXL, VMware, Bochs, VirtualBox, Hyper-V): gerechnet wird dort in Software.
const VIRTUAL: [u16; 6] = [0x1af4, 0x1b36, 0x15ad, 0x1234, 0x80ee, 0x1414];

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
    hardware(Path::new("/"))
}

#[tauri::command]
pub fn system_power() -> Result<Power> {
    Ok(power(Path::new("/")))
}

fn text(path: &Path) -> Option<String> {
    fs::read_to_string(path).ok().map(|s| s.trim().to_owned())
}

fn hex(path: &Path) -> Option<u32> {
    u32::from_str_radix(text(path)?.trim_start_matches("0x"), 16).ok()
}

fn hardware(root: &Path) -> Result<Hardware> {
    let meminfo = fs::read_to_string(root.join("proc/meminfo"))?;
    let memory_kb: u64 = meminfo
        .lines()
        .find_map(|l| l.strip_prefix("MemTotal:")?.split_whitespace().next()?.parse().ok())
        .unwrap_or(0);
    Ok(Hardware { gpus: gpus(root), cpu_threads: std::thread::available_parallelism().map_or(4, usize::from), memory_mb: memory_kb / 1024 })
}

fn gpus(root: &Path) -> Vec<Gpu> {
    // Anschlüsse heissen «card0-DP-1», Karten nur «card0»
    let is_card = |n: &str| n.strip_prefix("card").is_some_and(|i| !i.is_empty() && i.bytes().all(|b| b.is_ascii_digit()));
    let devices: BTreeSet<_> = fs::read_dir(root.join("sys/class/drm"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_str().is_some_and(is_card))
        // Der aufgelöste Pfad endet auf die PCI-Adresse; so zählt jedes Gerät nur einmal
        .filter_map(|e| fs::canonicalize(e.path().join("device")).ok())
        .collect();
    if devices.is_empty() {
        return Vec::new();
    }
    let ids = ["usr/share/misc/pci.ids", "usr/share/hwdata/pci.ids"]
        .iter()
        .find_map(|p| fs::read(root.join(p)).ok())
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_default();
    devices.iter().filter_map(|d| gpu(d, &ids)).collect()
}

/// `None` für Geräte ohne PCI-Kennung (vkms, vgem und Ähnliche) und für virtuelle Karten.
fn gpu(device: &Path, ids: &str) -> Option<Gpu> {
    let vendor = u16::try_from(hex(&device.join("vendor"))?).ok()?;
    let id = u16::try_from(hex(&device.join("device"))?).ok()?;
    // Klasse 0x03: Anzeigegerät
    if VIRTUAL.contains(&vendor) || hex(&device.join("class")).is_some_and(|c| c >> 16 != 0x03) {
        return None;
    }
    Some(Gpu { name: name(ids, vendor, id), dedicated_mb: dedicated_mb(device, vendor) })
}

fn dedicated_mb(device: &Path, vendor: u16) -> u64 {
    // Integrierte Intel-Grafik sitzt immer auf 00:02. Ihr grosses BAR ist nur ein Fenster in den Arbeitsspeicher.
    let address = device.file_name().and_then(|n| n.to_str()).unwrap_or_default();
    if vendor == INTEL && address.split_once(':').is_some_and(|(_, rest)| rest.starts_with("00:02.")) {
        return 0;
    }
    // amdgpu nennt die Grösse genau (bei APUs den reservierten Teil des Arbeitsspeichers)
    if let Some(bytes) = text(&device.join("mem_info_vram_total")).and_then(|s| s.parse::<u64>().ok()) {
        return bytes >> 20;
    }
    // Sonst das grösste vorab lesbare BAR. Mit Resizable BAR deckt es den ganzen Speicher ab, auf eine Zweierpotenz
    // aufgerundet (Arc B580: 16 GiB bei 12 GiB Speicher). Für die Schwellen der Einstufung genügt das.
    let bar = text(&device.join("resource")).map_or(0, |r| largest_prefetchable_bar(&r) >> 20);
    if bar > SMALL_BAR_MB {
        bar
    } else {
        UNKNOWN_DEDICATED_MB
    }
}

/// Jede Zeile: Anfang, Ende, Merkmale. Die ersten sechs sind die BARs.
fn largest_prefetchable_bar(resource: &str) -> u64 {
    const PREFETCH: u64 = 0x2000;
    resource
        .lines()
        .take(6)
        .filter_map(|line| {
            let mut v = line.split_whitespace().map(|s| u64::from_str_radix(s.trim_start_matches("0x"), 16).unwrap_or(0));
            let (start, end, flags) = (v.next()?, v.next()?, v.next()?);
            (flags & PREFETCH != 0 && end > start).then(|| end - start + 1)
        })
        .max()
        .unwrap_or(0)
}

/// Name aus pci.ids, sonst Hersteller und Kennung.
fn name(ids: &str, vendor: u16, device: u16) -> String {
    let (vendor_key, device_key) = (format!("{vendor:04x}  "), format!("\t{device:04x}  "));
    let mut lines = ids.lines();
    let listed_vendor = lines.find_map(|l| l.strip_prefix(&vendor_key));
    // Der Block des Herstellers endet mit der nächsten Zeile ohne Einrückung
    let listed_device = lines.take_while(|l| l.starts_with(['\t', '#']) || l.is_empty()).find_map(|l| l.strip_prefix(&device_key));
    let short = match vendor {
        INTEL => "Intel",
        NVIDIA => "NVIDIA",
        AMD => "AMD",
        _ => listed_vendor.unwrap_or("GPU"),
    };
    match listed_device {
        Some(d) => format!("{short} {d}"),
        None => format!("{short} [{vendor:04x}:{device:04x}]"),
    }
}

fn power(root: &Path) -> Power {
    let (mut online, mut offline, mut discharging, mut full_or_charging) = (false, false, false, false);
    let mut batteries = 0;
    let mut capacities = Vec::new();
    for dir in fs::read_dir(root.join("sys/class/power_supply")).into_iter().flatten().flatten().map(|e| e.path()) {
        // «Device» sind Akkus von Mäusen, Kopfhörern und anderem Zubehör
        if text(&dir.join("scope")).is_some_and(|s| s == "Device") {
            continue;
        }
        let kind = text(&dir.join("type")).unwrap_or_default();
        if kind == "Battery" {
            if text(&dir.join("present")).is_some_and(|p| p == "0") {
                continue;
            }
            batteries += 1;
            match text(&dir.join("status")).as_deref() {
                Some("Discharging") => discharging = true,
                Some("Charging" | "Full") => full_or_charging = true,
                _ => {}
            }
            capacities.extend(text(&dir.join("capacity")).and_then(|c| c.parse::<u32>().ok()).map(|c| c.min(100)));
        } else if kind == "Mains" || kind.starts_with("USB") {
            match text(&dir.join("online")).as_deref() {
                Some("0") => offline |= kind == "Mains",
                Some(_) => online = true,
                None => {}
            }
        }
    }
    let count = u32::try_from(capacities.len()).unwrap_or(0);
    Power {
        // Ein Netzteil am Strom geht vor; sonst zählt, was der Akku meldet
        on_battery: batteries > 0 && !online && (discharging || (offline && !full_or_charging)),
        battery_saver: text(&root.join("sys/firmware/acpi/platform_profile")).is_some_and(|p| p == "low-power"),
        percent: capacities.iter().sum::<u32>().checked_div(count).and_then(|p| u8::try_from(p).ok()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{os::unix::fs::symlink, path::PathBuf};

    /// Nachgebauter Dateibaum, der sich selbst wegräumt.
    struct Tree(PathBuf);

    impl Tree {
        fn new(name: &str) -> Self {
            let p = std::env::temp_dir().join(format!("sakura-system-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&p);
            fs::create_dir_all(&p).unwrap();
            Self(p)
        }

        fn file(&self, path: &str, content: &str) {
            let p = self.0.join(path);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, content).unwrap();
        }

        fn card(&self, card: &str, address: &str, vendor: &str, resource: &str) {
            let dev = format!("sys/devices/{address}");
            self.file(&format!("{dev}/vendor"), vendor);
            self.file(&format!("{dev}/device"), "0xe20b\n");
            self.file(&format!("{dev}/class"), "0x030000\n");
            self.file(&format!("{dev}/resource"), resource);
            let dir = self.0.join("sys/class/drm").join(card);
            fs::create_dir_all(&dir).unwrap();
            symlink(self.0.join(dev), dir.join("device")).unwrap();
        }
    }

    impl Drop for Tree {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const LARGE: &str = "0x00000000fb000000 0x00000000fbffffff 0x0000000000140204\n\
                         0x0000000000000000 0x0000000000000000 0x0000000000000000\n\
                         0x0000007800000000 0x0000007bffffffff 0x000000000014220c\n";
    const SMALL: &str = "0x00000000e0000000 0x00000000efffffff 0x000000000014220c\n";

    #[test]
    fn graphics_cards() {
        let t = Tree::new("gpu");
        t.file("proc/meminfo", "MemTotal:       32779660 kB\n");
        t.file("usr/share/misc/pci.ids", "8086  Intel Corporation\n# x\n\te20b  Battlemage G21 [Arc B580]\n10de  NVIDIA\n");
        t.card("card0", "0000:07:00.0", "0x8086\n", LARGE);
        t.card("card1", "0000:00:02.0", "0x8086\n", LARGE);
        t.card("card2", "0000:01:00.0", "0x10de\n", SMALL);
        t.card("card3", "0000:00:01.0", "0x1af4\n", SMALL);
        // Anschluss und zweiter Eintrag für dasselbe Gerät zählen nicht
        t.card("card0-DP-1", "0000:09:00.0", "0x8086\n", LARGE);
        t.card("card4", "0000:07:00.0", "0x8086\n", LARGE);
        let h = hardware(&t.0).unwrap();
        assert_eq!(h.memory_mb, 32011);
        let found: Vec<_> = h.gpus.iter().map(|g| (g.name.as_str(), g.dedicated_mb)).collect();
        assert_eq!(
            found,
            [("Intel Battlemage G21 [Arc B580]", 0), ("NVIDIA [10de:e20b]", UNKNOWN_DEDICATED_MB), ("Intel Battlemage G21 [Arc B580]", 16384)]
        );
    }

    #[test]
    fn desktop_with_wireless_mouse() {
        let t = Tree::new("desktop");
        t.file("sys/class/power_supply/hidpp_battery_0/type", "Battery\n");
        t.file("sys/class/power_supply/hidpp_battery_0/scope", "Device\n");
        t.file("sys/class/power_supply/hidpp_battery_0/status", "Discharging\n");
        t.file("sys/class/power_supply/hidpp_battery_0/capacity", "40\n");
        let p = power(&t.0);
        assert!(!p.on_battery && !p.battery_saver);
        assert_eq!(p.percent, None);
    }

    #[test]
    fn laptop() {
        let t = Tree::new("laptop");
        t.file("sys/class/power_supply/AC/type", "Mains\n");
        t.file("sys/class/power_supply/AC/online", "0\n");
        t.file("sys/class/power_supply/BAT0/type", "Battery\n");
        t.file("sys/class/power_supply/BAT0/status", "Discharging\n");
        t.file("sys/class/power_supply/BAT0/capacity", "57\n");
        t.file("sys/firmware/acpi/platform_profile", "low-power\n");
        let p = power(&t.0);
        assert!(p.on_battery && p.battery_saver);
        assert_eq!(p.percent, Some(57));
        t.file("sys/class/power_supply/AC/online", "1\n");
        assert!(!power(&t.0).on_battery);
    }
}
