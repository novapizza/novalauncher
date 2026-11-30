use super::{launch_command, open_outcome, LAUNCH_IDS};
use crate::install::Os;

#[test]
fn launches_a_windows_app_by_its_app_user_model_id() {
    assert_eq!(
        launch_command("novapad", Os::Windows),
        Ok(("explorer.exe", vec![r"shell:AppsFolder\com.novapad.app".to_string()]))
    );
}

#[test]
fn launches_a_mac_app_by_its_bundle_id() {
    assert_eq!(
        launch_command("novapad", Os::Mac),
        Ok(("open", vec!["-b".to_string(), "com.novapad.app".to_string()]))
    );
}

#[test]
fn refuses_an_unknown_or_unsafe_product_id() {
    for slug in ["nope", "", "../novapad", "novapad\" & calc"] {
        assert_eq!(launch_command(slug, Os::Windows), Err(format!("unknown product {slug:?}")), "{slug}");
    }
}

#[test]
fn refuses_a_product_without_a_launch_id_for_this_os() {
    // NovaFinder ships for macOS only; novasuite gives NovaKey no Windows app id.
    for slug in ["novafinder", "novakey"] {
        assert_eq!(
            launch_command(slug, Os::Windows),
            Err(format!("cannot launch {slug}: novasuite has no Windows app id for it")),
        );
    }
}

#[test]
fn reports_why_open_could_not_launch_a_mac_app() {
    assert_eq!(open_outcome(true, b""), Ok(()));
    assert_eq!(
        open_outcome(false, b"Unable to find application with bundle identifier com.nmtr.app\n"),
        Err("could not launch: Unable to find application with bundle identifier com.nmtr.app".to_string())
    );
    assert_eq!(open_outcome(false, b"  "), Err("could not launch: open failed without a message".to_string()));
}

#[test]
fn every_launch_id_matches_the_novasuite_snapshot_and_none_is_left_out() {
    let snapshot = include_str!("../../../src/ui/catalog.data.js");
    let ids_in = |key: &str| -> Vec<String> {
        let marker = format!("\"{key}\": \"");
        snapshot
            .match_indices(&marker)
            .map(|(at, _)| {
                let rest = &snapshot[at + marker.len()..];
                rest[..rest.find('"').unwrap()].to_string()
            })
            .collect()
    };
    let mut windows: Vec<String> =
        LAUNCH_IDS.iter().filter_map(|ids| ids.windows_app_id).map(str::to_string).collect();
    let mut mac: Vec<String> = LAUNCH_IDS.iter().map(|ids| ids.mac_bundle_id.to_string()).collect();
    let (mut snapshot_windows, mut snapshot_mac) = (ids_in("appId"), ids_in("bundleId"));
    for list in [&mut windows, &mut mac, &mut snapshot_windows, &mut snapshot_mac] {
        list.sort();
    }
    assert_eq!(windows, snapshot_windows);
    assert_eq!(mac, snapshot_mac);
    for ids in LAUNCH_IDS {
        assert!(snapshot.contains(&format!("\"slug\": \"{}\"", ids.slug)), "{}", ids.slug);
    }
}
