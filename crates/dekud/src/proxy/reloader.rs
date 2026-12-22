use anyhow::{Context, Result};
use std::path::{Path, PathBuf};

fn env_override(name: &str) -> Option<String> {
    if deku_core::dev_hooks::enabled() {
        std::env::var(name).ok()
    } else {
        None
    }
}

fn angie_bin() -> String {
    env_override("DEKU_ANGIE_BIN").unwrap_or_else(|| "angie".to_string())
}

fn kill_bin() -> String {
    env_override("DEKU_KILL_BIN").unwrap_or_else(|| "kill".to_string())
}

/// Where a running Angie keeps its process id. Its packages use the first of these.
pub fn pid_path() -> PathBuf {
    if let Some(path) = env_override("DEKU_ANGIE_PID_PATH") {
        return PathBuf::from(path);
    }
    let packaged = PathBuf::from("/run/angie.pid");
    let nested = PathBuf::from("/run/angie/angie.pid");
    if !packaged.exists() && nested.exists() {
        return nested;
    }
    packaged
}

pub async fn validate() -> Result<()> {
    let output = tokio::process::Command::new(angie_bin())
        .args(["-t", "-q"])
        .output()
        .await?;

    if output.status.success() {
        return Ok(());
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    anyhow::bail!("angie config validation failed: {}{}", stdout, stderr);
}

/// The banner Angie prints for `-V`.
///
/// The build options are in this output, and they are the only way to tell
/// whether the module a feature needs was compiled in.
pub async fn version() -> Result<String> {
    let output = tokio::process::Command::new(angie_bin())
        .arg("-V")
        .output()
        .await?;

    // Angie prints the banner to stderr.
    let mut banner = String::from_utf8_lossy(&output.stdout).to_string();
    banner.push_str(&String::from_utf8_lossy(&output.stderr));

    if !output.status.success() && banner.trim().is_empty() {
        anyhow::bail!(
            "angie -V produced no output and exited with {}",
            output.status
        );
    }
    Ok(banner)
}

/// The effective configuration, as Angie resolves it.
///
/// `angie -T` writes every included file, each preceded by a marker naming its
/// path, which is how a caller can tell whether a directory is included at all.
/// An include that is missing is otherwise invisible: the files sit on disk and
/// Angie never reads them.
pub async fn dump() -> Result<String> {
    let output = tokio::process::Command::new(angie_bin())
        .args(["-T"])
        .output()
        .await?;

    if !output.status.success() {
        anyhow::bail!(
            "angie -T failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }

    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// The configuration files Angie actually loaded, from `-T` output.
pub fn loaded_config_files(dump: &str) -> Vec<String> {
    dump.lines()
        .filter_map(|line| line.trim().strip_prefix("# configuration file "))
        .filter_map(|rest| rest.strip_suffix(':'))
        .map(|path| path.to_string())
        .collect()
}

/// Reload Angie configuration.
///
/// Sends SIGHUP to the running angie process found in the standard pid file.
/// If the pid file doesn't exist (e.g. Angie not installed yet), this is a
/// no-op with a debug log rather than an error — callers should not fail
/// deploys because Angie isn't installed yet.
pub async fn reload() -> Result<()> {
    let pid_path = pid_path();

    if !pid_path.exists() {
        tracing::debug!("angie pid file not found — skipping reload");
        return Ok(());
    }

    validate().await?;

    let pid_str = tokio::fs::read_to_string(&pid_path).await?;
    let pid = pid_str
        .trim()
        .parse::<u32>()
        .map_err(|_| anyhow::anyhow!("invalid angie pid: {pid_str}"))?;

    let status = tokio::process::Command::new(kill_bin())
        .args(["-HUP", &pid.to_string()])
        .status()
        .await?;

    if !status.success() {
        anyhow::bail!("failed to send SIGHUP to angie (pid {pid})");
    }

    tracing::info!(pid, "angie reloaded");
    Ok(())
}

/// The app config file names in a directory, which Angie is expected to load.
///
/// Compared by name rather than by full path: an include may reach the
/// directory through a symlink or a different spelling, and the question is
/// whether Angie reads the file at all, not how it spells the path.
pub fn app_config_files(conf_dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(conf_dir) else {
        return Vec::new();
    };

    let mut files: Vec<String> = entries
        .flatten()
        // A directory can be named `something.conf`; only files are configs.
        .filter(|entry| entry.path().is_file())
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "conf"))
        // The ACME configuration shares the directory but belongs to no app.
        .filter(|entry| {
            entry
                .path()
                .file_name()
                .is_some_and(|name| crate::acme::file::is_app_config_file(&name.to_string_lossy()))
        })
        .filter_map(|entry| {
            entry
                .path()
                .file_name()
                .map(|name| name.to_string_lossy().to_string())
        })
        .collect();
    files.sort();
    files
}

/// The app configs on disk that the effective configuration does not load.
pub fn missing_app_configs(expected: &[String], loaded: &[String]) -> Vec<String> {
    let loaded_names: Vec<&str> = loaded
        .iter()
        .filter_map(|path| path.rsplit('/').next())
        .collect();

    expected
        .iter()
        .filter(|name| !loaded_names.contains(&name.as_str()))
        .cloned()
        .collect()
}

/// What was done about the app config include.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IncludeAction {
    /// Angie already loads the directory.
    AlreadyLoaded,
    /// Includes were added, and Angie now loads it.
    Added,
    /// The includes are in place and Angie still does not load it.
    Unexplained,
}

/// Whether the effective configuration loads every app config, or would once there are any.
fn loads_app_configs(conf_dir: &Path, dump: &str) -> bool {
    let glob = format!("include {}/*.conf;", conf_dir.display());
    let included = dump
        .lines()
        .any(|line| line.split_whitespace().collect::<Vec<_>>().join(" ") == glob);
    let expected = app_config_files(conf_dir);
    included
        || (!expected.is_empty()
            && missing_app_configs(&expected, &loaded_config_files(dump)).is_empty())
}

/// The include of the app config directory, for a configuration that loads its parent.
fn app_include_path(conf_dir: &Path) -> Option<PathBuf> {
    Some(conf_dir.parent()?.join("deku-apps.conf"))
}

fn app_include_contents(conf_dir: &Path) -> String {
    format!(
        "# Written by Deku so Angie loads the app vhosts. Do not edit.\ninclude {}/*.conf;\n",
        conf_dir.display()
    )
}

/// The include that reaches Deku's files from `http.d`, the only directory the configuration in
/// Angie's packages loads. App names cannot contain `+`, so no app's config has this name.
fn bridge_path(conf_dir: &Path) -> Option<PathBuf> {
    Some(
        conf_dir
            .parent()?
            .parent()?
            .join("http.d/deku+include.conf"),
    )
}

/// Limited to Deku's own files: anything else beside them was never loaded, and may not be valid.
fn bridge_contents(conf_root: &Path) -> String {
    format!(
        "# Written by Deku so Angie loads its configuration. Do not edit.\ninclude {}/deku-*.conf;\n",
        conf_root.display()
    )
}

/// Make Angie load the app config directory, returning what was done.
///
/// Angie's packages load only `/etc/angie/http.d`, but an operator may have included Deku's
/// directory another way, and loading it twice is an error. So the effective configuration decides
/// what is added, and additions Angie rejects are taken back.
pub async fn ensure_app_config_include(conf_dir: &Path) -> Result<IncludeAction> {
    if loads_app_configs(conf_dir, &dump().await?) {
        return Ok(IncludeAction::AlreadyLoaded);
    }

    let mut added = Vec::new();
    let result = add_includes(conf_dir, &mut added).await;
    if !matches!(result, Ok(IncludeAction::Added)) {
        for path in &added {
            let _ = std::fs::remove_file(path);
        }
        return result;
    }

    if let Err(error) = reload().await {
        tracing::warn!("added the app config include but could not reload Angie: {error}");
    }
    result
}

async fn add_includes(conf_dir: &Path, added: &mut Vec<PathBuf>) -> Result<IncludeAction> {
    let (Some(include), Some(bridge), Some(conf_root)) = (
        app_include_path(conf_dir),
        bridge_path(conf_dir),
        conf_dir.parent(),
    ) else {
        anyhow::bail!(
            "cannot place an include beside {}: it has no parent directory",
            conf_dir.display()
        );
    };

    for (path, contents) in [
        (include, app_include_contents(conf_dir)),
        (bridge, bridge_contents(conf_root)),
    ] {
        if !path.exists() && path.parent().is_some_and(Path::is_dir) {
            std::fs::write(&path, contents)
                .with_context(|| format!("writing the Angie include at {}", path.display()))?;
            added.push(path);
        }
        if loads_app_configs(conf_dir, &dump().await?) {
            return Ok(IncludeAction::Added);
        }
    }
    Ok(IncludeAction::Unexplained)
}

#[cfg(test)]
mod tests {
    use super::{
        app_config_files, app_include_path, bridge_contents, bridge_path, loads_app_configs,
        missing_app_configs,
    };
    use std::path::{Path, PathBuf};

    fn names(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn only_config_files_are_expected() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("demo.conf"), "server {}").expect("write");
        std::fs::write(dir.path().join("notes.txt"), "ignore me").expect("write");
        std::fs::create_dir(dir.path().join("sub.conf")).expect("dir");

        assert_eq!(app_config_files(dir.path()), names(&["demo.conf"]));
    }

    #[test]
    fn a_config_the_effective_configuration_omits_is_reported() {
        // Angie's `-T` output names every file it loaded.
        let loaded = names(&["/etc/angie/angie.conf", "/etc/angie/conf.d/deku/demo.conf"]);
        assert_eq!(
            missing_app_configs(&names(&["demo.conf", "shop.conf"]), &loaded),
            names(&["shop.conf"]),
            "a config that is not loaded must be named"
        );
    }

    #[test]
    fn nothing_is_reported_when_every_config_is_loaded() {
        let loaded = names(&["/etc/angie/conf.d/deku/demo.conf"]);
        assert!(missing_app_configs(&names(&["demo.conf"]), &loaded).is_empty());
    }

    #[test]
    fn an_empty_directory_counts_as_loaded_only_when_it_is_included() {
        let dir = tempfile::tempdir().expect("tempdir");
        let glob = format!("    include   {}/*.conf;", dir.path().display());

        assert!(loads_app_configs(dir.path(), &glob));
        assert!(!loads_app_configs(dir.path(), &format!("#{glob}")));
        assert!(!loads_app_configs(
            dir.path(),
            "include /etc/angie/http.d/*.conf;"
        ));
    }

    #[test]
    fn the_includes_reach_the_app_configs_from_http_d() {
        let conf_dir = Path::new("/etc/angie/conf.d/deku");
        assert_eq!(
            bridge_path(conf_dir),
            Some(PathBuf::from("/etc/angie/http.d/deku+include.conf"))
        );
        assert!(bridge_contents(Path::new("/etc/angie/conf.d"))
            .ends_with("include /etc/angie/conf.d/deku-*.conf;\n"));
        assert_eq!(
            app_include_path(conf_dir),
            Some(PathBuf::from("/etc/angie/conf.d/deku-apps.conf"))
        );
    }
}
