pub mod dashboard;
pub mod reloader;
pub mod writer;

use anyhow::{Context, Result};
use deku_core::types::Upstream;
use std::path::{Path, PathBuf};

#[cfg(test)]
pub(crate) use reloader::pid_path;
pub use reloader::{
    app_config_files, dump, ensure_app_config_include, loaded_config_files, missing_app_configs,
    reload, version, IncludeAction,
};
pub use writer::{
    app_config_path, read_app_config, remove_app_config, write_app_config, write_raw_app_config,
};

pub struct DesiredAppConfig<'a> {
    /// The environment `domains`, `upstreams`, and `tls` describe. Vhosts for the
    /// other environments are derived from the database.
    pub environment_id: &'a str,
    pub domains: &'a [String],
    pub upstreams: &'a [Upstream],
    pub tls: bool,
    /// Per-app auth from `app_auth`, or `None` when the app is public.
    pub auth: Option<&'a crate::db::queries::AppAuthRecord>,
    /// When true, the app serves a 503 instead of proxying.
    pub maintenance: bool,
    pub maintenance_message: Option<&'a str>,
    pub redirects: &'a [crate::db::queries::Redirect],
}

/// Per-app proxy state loaded from the database.
#[derive(Default)]
pub struct AppProxyExtras {
    pub auth: Option<crate::db::queries::AppAuthRecord>,
    pub maintenance: bool,
    pub maintenance_message: Option<String>,
    pub redirects: Vec<crate::db::queries::Redirect>,
}

/// Load auth, maintenance, and redirects for an app.
pub async fn load_extras(pool: &sqlx::SqlitePool, app_id: &str) -> Result<AppProxyExtras> {
    let auth = crate::db::queries::get_app_auth(pool, app_id).await?;
    let (maintenance, maintenance_message) =
        crate::db::queries::get_app_maintenance(pool, app_id).await?;
    let redirects = crate::db::queries::list_redirects(pool, app_id).await?;
    Ok(AppProxyExtras {
        auth,
        maintenance,
        maintenance_message,
        redirects,
    })
}

pub fn cert_path(app_name: &str) -> PathBuf {
    PathBuf::from(format!("/etc/angie/ssl/deku_{app_name}.crt"))
}

pub fn key_path(app_name: &str) -> PathBuf {
    PathBuf::from(format!("/etc/angie/ssl/deku_{app_name}.key"))
}

/// The certificate a derived hostname is served with, once one is ready.
///
/// A wildcard certificate for the global domain covers every environment and
/// per-deployment hostname. Until Angie has obtained it the hostnames are served
/// over HTTP alone, which is why this is only a source once the file is on disk:
/// a vhost cannot serve a certificate that has not been issued, and naming one
/// that is not there would stop the whole configuration from loading.
///
/// Once the certificate exists, the vhosts that serve it reference it by
/// variable, so a renewal replaces what they serve without them being written
/// again. Before it exists they are written without TLS, which means a hostname
/// starts being served over HTTPS on the first reconcile after issuance.
fn derived_certificate(acme: Option<&crate::config::AcmeConfig>) -> Option<writer::CertSource> {
    let acme = acme?;
    crate::acme::file::wildcard_issued(acme).then(|| writer::CertSource::Acme {
        client: crate::acme::file::WILDCARD_CLIENT.to_string(),
    })
}

/// A set of production domains served the same way.
#[derive(Debug, Clone, PartialEq, Eq)]
struct DomainGroup {
    domains: Vec<String>,
    cert: Option<writer::CertSource>,
    acme_client: Option<String>,
}

/// Whether the wildcard for `global_domain` covers `domain`: the global domain
/// itself, or a name exactly one label below it.
pub(crate) fn covered_by_wildcard(domain: &str, global_domain: &str) -> bool {
    let domain = domain.trim().to_ascii_lowercase();
    let global = global_domain.trim().to_ascii_lowercase();
    domain == global
        || domain
            .strip_suffix(&format!(".{global}"))
            .is_some_and(|label| !label.is_empty() && !label.contains('.'))
}

/// Split production's domains by where each one's certificate comes from.
///
/// - A `manual` domain of an app with HTTPS on is served the installed files,
///   and so is an `auto` domain of such an app that Angie is not working on.
/// - An `auto` domain the issued wildcard covers is served the wildcard.
/// - An `auto` domain Angie is working on gets a vhost of its own that
///   references its client, and is served that client's certificate once one
///   has been issued. It has to be alone: Angie certifies every name of every
///   server block that references a client.
/// - Everything else is served over HTTP.
///
/// With custom domain certificates off and no wildcard, this is one group,
/// exactly what production rendered before per-domain certificates existed.
fn plan_production_domains(
    domains: &[String],
    tls: &[crate::acme::domains::DomainTls],
    app_tls: bool,
    app_name: &str,
    global_domain: Option<&str>,
    acme: Option<&crate::config::AcmeConfig>,
) -> Vec<DomainGroup> {
    use crate::acme::domains::{client_name, supports_http_challenge, CertState, TlsMode};

    let wildcard_ready = acme.is_some_and(crate::acme::file::wildcard_issued);
    let custom_domains = acme.is_some_and(|acme| acme.enabled && acme.custom_domains);

    let mut manual = Vec::new();
    let mut wildcard = Vec::new();
    let mut plain = Vec::new();
    let mut own = Vec::new();

    for domain in domains {
        let (mode, state) = tls
            .iter()
            .find(|entry| entry.domain == *domain)
            .map_or((TlsMode::Auto, CertState::Pending), |entry| {
                (entry.mode, entry.state)
            });

        match mode {
            TlsMode::Manual if app_tls => manual.push(domain.clone()),
            TlsMode::Manual | TlsMode::Off => plain.push(domain.clone()),
            TlsMode::Auto => {
                if wildcard_ready
                    && global_domain.is_some_and(|global| covered_by_wildcard(domain, global))
                {
                    wildcard.push(domain.clone());
                } else if custom_domains
                    && supports_http_challenge(domain)
                    && matches!(
                        state,
                        CertState::Issuing | CertState::Active | CertState::Failed
                    )
                {
                    let client = client_name(domain);
                    let issued = acme.is_some_and(|acme| {
                        crate::acme::file::certificate_issued(
                            &acme.client_path.join(&client).join("certificate.pem"),
                        )
                    });
                    own.push(DomainGroup {
                        domains: vec![domain.clone()],
                        cert: issued.then(|| writer::CertSource::Acme {
                            client: client.clone(),
                        }),
                        acme_client: Some(client),
                    });
                } else if app_tls {
                    // An app that serves an installed certificate keeps serving
                    // it until Angie has one of its own for the domain.
                    manual.push(domain.clone());
                } else {
                    plain.push(domain.clone());
                }
            }
        }
    }

    let mut groups = Vec::new();
    if !manual.is_empty() {
        groups.push(DomainGroup {
            domains: manual,
            cert: Some(writer::CertSource::File {
                cert: cert_path(app_name),
                key: key_path(app_name),
            }),
            acme_client: None,
        });
    }
    if !wildcard.is_empty() {
        groups.push(DomainGroup {
            domains: wildcard,
            cert: Some(writer::CertSource::Acme {
                client: crate::acme::file::WILDCARD_CLIENT.to_string(),
            }),
            acme_client: None,
        });
    }
    groups.extend(own);
    if !plain.is_empty() {
        groups.push(DomainGroup {
            domains: plain,
            cert: None,
            acme_client: None,
        });
    }
    groups
}

/// The ACME clients the vhosts reference, declared in the same file.
///
/// A domain whose requests keep failing keeps its client, so its vhost stays
/// valid, but the client is turned off so reloads stop asking the certificate
/// authority on its behalf.
fn acme_clients_for(
    vhosts: &[writer::VhostConfig],
    tls: &[crate::acme::domains::DomainTls],
    acme: Option<&crate::config::AcmeConfig>,
) -> Vec<writer::AcmeClient> {
    let Some(acme) = acme else {
        return Vec::new();
    };
    vhosts
        .iter()
        .filter_map(|vhost| {
            let name = vhost.acme_client.clone()?;
            let paused = vhost.domains.first().is_some_and(|domain| {
                tls.iter().any(|entry| {
                    entry.domain == *domain
                        && entry.state == crate::acme::domains::CertState::Failed
                })
            });
            Some(writer::AcmeClient {
                name,
                directory: acme.directory.clone(),
                account_key: crate::acme::domains::account_key_path(acme),
                enabled: !paused,
            })
        })
        .collect()
}

/// Whether an app has anything to route.
///
/// An app with no domain of its own is still reachable through the derived
/// environment and per-deployment hostnames under the global domain, so the
/// absence of app domains alone must not stop the proxy from being configured:
/// the deploy output and the routing view both report those hostnames.
pub fn has_routable_hosts(domains: &[String], global_domain: Option<&str>) -> bool {
    !domains.is_empty() || global_domain.is_some_and(|domain| !domain.trim().is_empty())
}

/// The hostname an environment is reachable at.
///
/// `None` without a global domain: there is no name to route on. Production is
/// reached at the app's own domains, so only other environments have one of
/// these.
pub fn environment_hostname(
    app_name: &str,
    environment_slug: &str,
    global_domain: Option<&str>,
) -> Option<String> {
    let global_domain = global_domain?;
    Some(format!("{app_name}-{environment_slug}.{global_domain}"))
}

/// A hostname Angie serves for an app beyond the app's own domains.
#[derive(Debug, Clone, serde::Serialize)]
pub struct DerivedHostname {
    pub hostname: String,
    /// The environment slug this hostname belongs to.
    pub environment: String,
    /// The deployment this hostname pins, when it is a per-deployment URL.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deployment_id: Option<String>,
}

/// The hostnames an app is reachable at beyond its own domains.
///
/// Derived from the same rules the proxy writes, so a view of routing cannot
/// disagree with what is actually served. Only hostnames with something behind
/// them are listed, matching the proxy's rule of not writing a vhost that has
/// nothing to serve.
pub async fn derived_hostnames(
    pool: &sqlx::SqlitePool,
    app_id: &str,
    app_name: &str,
    global_domain: Option<&str>,
) -> Result<Vec<DerivedHostname>> {
    let Some(global_domain) = global_domain.filter(|domain| !domain.trim().is_empty()) else {
        return Ok(Vec::new());
    };

    // Read once, outside the loop: whether the app has domains of its own
    // decides whether production has an environment hostname, and that is a
    // property of the app rather than of any one environment.
    let app_has_domains = !crate::db::queries::list_domain_names(pool, app_id)
        .await?
        .is_empty();

    let mut hostnames = Vec::new();
    for environment in crate::db::queries::list_environments(pool, app_id).await? {
        let serving = !crate::db::queries::list_web_upstreams(pool, app_id, &environment.id)
            .await?
            .is_empty();
        if !serving {
            continue;
        }

        // Production is reached at the app's own domains, so it has no
        // environment hostname — except without any, where the proxy serves it
        // one and this view has to report the hostname that is actually written.
        if !environment.is_production || !app_has_domains {
            if let Some(hostname) =
                environment_hostname(app_name, &environment.slug, Some(global_domain))
            {
                hostnames.push(DerivedHostname {
                    hostname,
                    environment: environment.slug.clone(),
                    deployment_id: None,
                });
            }
        }

        for (deployment_id, _) in
            crate::db::queries::list_deployment_upstream_ports(pool, app_id, &environment.id)
                .await?
        {
            if let Some(hostname) = deployment_hostname(
                app_name,
                &environment.slug,
                &deployment_id,
                Some(global_domain),
            ) {
                hostnames.push(DerivedHostname {
                    hostname,
                    environment: environment.slug.clone(),
                    deployment_id: Some(deployment_id),
                });
            }
        }
    }

    Ok(hostnames)
}

/// The hostname a retained deployment is reachable at.
///
/// `None` when no global domain is configured: a per-deployment URL is a
/// hostname, and there is nothing to route on without a domain. The id is
/// shortened because this is a DNS label; the vhost key keeps the whole id.
pub fn deployment_hostname(
    app_name: &str,
    environment_slug: &str,
    deployment_id: &str,
    global_domain: Option<&str>,
) -> Option<String> {
    let global_domain = global_domain?;
    let short = &deployment_id[..8.min(deployment_id.len())];
    Some(format!(
        "{app_name}-{environment_slug}-{short}.{global_domain}"
    ))
}

/// The environment's `tls_enabled` flag, for a vhost derived from the database.
async fn app_tls_enabled(pool: &sqlx::SqlitePool, app_id: &str) -> Result<bool> {
    Ok(crate::db::queries::get_app_by_id(pool, app_id)
        .await
        .map(|app| app.tls_enabled)
        .unwrap_or(false))
}

/// Build every vhost of an app: production plus one per environment.
///
/// Production keeps the app's own domains. Each environment gets a derived
/// `<app>-<slug>.<global_domain>` hostname, and none is served when no global
/// domain is configured, since there would be no name to route on.
///
/// The caller's environment is taken as given (it may know about containers a
/// deploy has not finished recording); every other environment is read from the
/// database. That asymmetry is deliberate: it lets a deploy write the
/// environment it just rolled out without deriving the others from stale state,
/// while never letting a deploy's upstreams leak into another environment's
/// vhost.
async fn build_vhosts(
    pool: &sqlx::SqlitePool,
    global_domain: Option<&str>,
    acme: Option<&crate::config::AcmeConfig>,
    app_id: &str,
    app_name: &str,
    desired: &DesiredAppConfig<'_>,
) -> Result<Vec<writer::VhostConfig>> {
    let environments = crate::db::queries::list_environments(pool, app_id).await?;
    // Decided once for the whole file: the certificate either exists or it does
    // not, and every derived hostname of every environment is served the same
    // way.
    let derived_cert = derived_certificate(acme);
    let mut vhosts = Vec::new();

    for environment in environments {
        // The caller described this one; the rest come from the database.
        let from_caller = environment.id == desired.environment_id;

        let (key, domains) = if environment.is_production {
            let mut domains = if from_caller {
                desired.domains.to_vec()
            } else {
                crate::db::queries::list_domain_names(pool, app_id).await?
            };
            // Production is normally reached at the app's own domains, so it has
            // no environment hostname of its own. An app with no domains would
            // then have no stable production hostname at all, only the
            // per-deployment URLs below that change with every deploy, so it
            // takes the same environment hostname the others get.
            if domains.is_empty() {
                domains.extend(environment_hostname(
                    app_name,
                    &environment.slug,
                    global_domain,
                ));
            }
            (app_name.to_string(), domains)
        } else {
            let Some(global_domain) = global_domain else {
                continue;
            };
            let hostname = environment_hostname(app_name, &environment.slug, Some(global_domain))
                .expect("a global domain is in hand");
            (format!("{app_name}-{}", environment.slug), vec![hostname])
        };

        // Only production is served on the app's own domains, and so only
        // production uses the certificate issued for them. An environment is
        // served on a derived hostname, which that certificate does not cover,
        // so naming it would point the vhost at a file that does not exist.
        let (upstreams, tls_enabled) = if from_caller {
            (desired.upstreams.to_vec(), desired.tls)
        } else {
            let upstreams =
                crate::db::queries::list_web_upstreams(pool, app_id, &environment.id).await?;
            let tls = if environment.is_production {
                app_tls_enabled(pool, app_id).await?
            } else {
                false
            };
            (upstreams, tls)
        };

        if environment.is_production {
            let tls = crate::db::queries::list_domain_tls(pool, app_id).await?;
            for group in
                plan_production_domains(&domains, &tls, tls_enabled, app_name, global_domain, acme)
            {
                vhosts.push(writer::VhostConfig {
                    key: key.clone(),
                    domains: group.domains,
                    upstreams: upstreams.clone(),
                    cert: group.cert,
                    acme_client: group.acme_client,
                });
            }
        } else {
            vhosts.push(writer::VhostConfig {
                key,
                domains,
                upstreams,
                cert: derived_cert.clone(),
                acme_client: None,
            });
        }

        // One vhost per retained deployment, so a specific build stays reachable
        // at its own hostname after it stops being the environment's live one.
        // Only deployments whose containers are still running appear, which is
        // exactly the retention set the deploy path keeps alive.
        if let Some(global_domain) = global_domain {
            let deployments =
                crate::db::queries::list_deployment_upstream_ports(pool, app_id, &environment.id)
                    .await?;
            for (deployment_id, ports) in deployments {
                let Some(hostname) = deployment_hostname(
                    app_name,
                    &environment.slug,
                    &deployment_id,
                    Some(global_domain),
                ) else {
                    continue;
                };
                // The vhost key keeps the whole id even though the hostname is
                // shortened: it names the upstream and the log files, where a
                // truncated id could collide and merge two deployments' traffic.
                vhosts.push(writer::VhostConfig {
                    domains: vec![hostname],
                    upstreams: ports
                        .into_iter()
                        .map(|port| Upstream {
                            host: "127.0.0.1".to_string(),
                            port,
                        })
                        .collect(),
                    key: format!("{app_name}-{}-{deployment_id}", environment.slug),
                    cert: derived_cert.clone(),
                    acme_client: None,
                });
            }
        }
    }

    // A vhost with nothing to serve is omitted rather than pointed at nothing.
    vhosts.retain(|vhost| !vhost.domains.is_empty() && !vhost.upstreams.is_empty());
    Ok(vhosts)
}

/// Rewrite an app's vhosts from the database and reload Angie.
///
/// Every vhost is derived here: production from the app's domains, its running
/// web containers, and its TLS flag, and each environment from its own. This is
/// the one way to re-render an app without a deploy supplying state, so callers
/// that change what should be routed — a domain, auth, or the containers that
/// exist — all land on the same result.
pub async fn reconcile_app(
    pool: &sqlx::SqlitePool,
    conf_dir: &Path,
    global_domain: Option<&str>,
    acme: Option<&crate::config::AcmeConfig>,
    app_id: &str,
    app_name: &str,
) -> Result<()> {
    let production = crate::db::queries::ensure_production_environment(pool, app_id).await?;
    let domains = crate::db::queries::list_domain_names(pool, app_id).await?;
    let upstreams = crate::db::queries::list_web_upstreams(pool, app_id, &production.id).await?;
    let extras = load_extras(pool, app_id).await?;
    let tls = app_tls_enabled(pool, app_id).await?;

    apply_app_config(
        pool,
        conf_dir,
        global_domain,
        acme,
        app_id,
        app_name,
        Some(DesiredAppConfig {
            environment_id: &production.id,
            domains: &domains,
            upstreams: &upstreams,
            tls,
            auth: extras.auth.as_ref(),
            maintenance: extras.maintenance,
            maintenance_message: extras.maintenance_message.as_deref(),
            redirects: &extras.redirects,
        }),
    )
    .await
}

/// Write every vhost of an app and reload Angie, restoring the previous config
/// when it will not load.
///
/// `desired` describes one environment; the others are derived from the
/// database. Passing `None` removes the app's config and credential file.
pub async fn apply_app_config(
    pool: &sqlx::SqlitePool,
    conf_dir: &Path,
    global_domain: Option<&str>,
    acme: Option<&crate::config::AcmeConfig>,
    app_id: &str,
    app_name: &str,
    desired: Option<DesiredAppConfig<'_>>,
) -> Result<()> {
    let previous = read_app_config(conf_dir, app_name)?;

    let vhosts = match &desired {
        Some(config) => build_vhosts(pool, global_domain, acme, app_id, app_name, config).await?,
        None => Vec::new(),
    };
    let tls = crate::db::queries::list_domain_tls(pool, app_id).await?;
    let clients = acme_clients_for(&vhosts, &tls, acme);

    if vhosts.is_empty() {
        remove_app_config(conf_dir, app_name)?;
    } else {
        let config = desired
            .as_ref()
            .expect("vhosts are only built from a desired config");
        write_app_config(
            conf_dir,
            app_name,
            &clients,
            &vhosts,
            &writer::AppVhostPolicy {
                auth: config.auth,
                maintenance: config.maintenance,
                maintenance_message: config.maintenance_message,
                redirects: config.redirects,
            },
        )?;
    }

    if let Err(error) = reload().await {
        tracing::warn!(
            app = app_name,
            "angie apply failed, restoring previous config: {error}"
        );
        restore_previous_app_config(conf_dir, app_name, previous.as_deref())
            .with_context(|| format!("restoring previous angie config for {app_name}"))?;

        if let Err(rollback_error) = reload().await {
            return Err(error).context(format!(
                "failed to apply angie config for {app_name}; rollback reload also failed: {rollback_error}"
            ));
        }

        return Err(error).context(format!(
            "failed to apply angie config for {app_name}; restored previous config"
        ));
    }

    Ok(())
}

fn restore_previous_app_config(
    conf_dir: &Path,
    app_name: &str,
    previous: Option<&[u8]>,
) -> Result<()> {
    match previous {
        Some(contents) => write_raw_app_config(conf_dir, app_name, contents),
        None => remove_app_config(conf_dir, app_name),
    }
}

#[cfg(test)]
mod tests {
    use super::{app_config_path, apply_app_config, write_raw_app_config, DesiredAppConfig};
    use deku_core::types::Upstream;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::OnceLock;
    use tokio::sync::Mutex;

    fn env_lock() -> &'static Mutex<()> {
        static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
        LOCK.get_or_init(|| Mutex::new(()))
    }

    /// A migrated pool holding one app with a production environment.
    async fn pool_with_environment(app_id: &str) -> sqlx::SqlitePool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("pool");
        crate::db::migrate(&pool).await.expect("migrate");
        sqlx::query(
            "INSERT INTO apps (id, name, status, created_at) \
             VALUES (?1, 'demo', 'created', CURRENT_TIMESTAMP)",
        )
        .bind(app_id)
        .execute(&pool)
        .await
        .expect("insert app");
        sqlx::query(
            "INSERT INTO environments (id, app_id, name, slug, is_production, created_at) \
             VALUES ('env-prod', ?1, 'production', 'production', 1, CURRENT_TIMESTAMP)",
        )
        .bind(app_id)
        .execute(&pool)
        .await
        .expect("insert environment");
        pool
    }

    /// Seed an environment with a live deployment and one running web replica.
    async fn seed_environment(
        pool: &sqlx::SqlitePool,
        app_id: &str,
        slug: &str,
        is_production: bool,
        port: i64,
    ) -> String {
        let environment_id = format!("env-{slug}");
        let deployment_id = format!("dep-{slug}");
        sqlx::query(
            "INSERT INTO environments (id, app_id, name, slug, is_production, created_at) \
             VALUES (?1, ?2, ?3, ?3, ?4, CURRENT_TIMESTAMP)",
        )
        .bind(&environment_id)
        .bind(app_id)
        .bind(slug)
        .bind(is_production)
        .execute(pool)
        .await
        .expect("insert environment");
        sqlx::query(
            "INSERT INTO deployments (id, app_id, environment_id, status, builder, image_tag, created_at) \
             VALUES (?1, ?2, ?3, 'live', 'dockerfile', 'deku/x:1', CURRENT_TIMESTAMP)",
        )
        .bind(&deployment_id)
        .bind(app_id)
        .bind(&environment_id)
        .execute(pool)
        .await
        .expect("insert deployment");
        sqlx::query(
            "INSERT INTO containers (id, app_id, deployment_id, process_type, status, host_port, created_at) \
             VALUES (?1, ?2, ?3, 'web', 'running', ?4, CURRENT_TIMESTAMP)",
        )
        .bind(format!("c-{slug}"))
        .bind(app_id)
        .bind(&deployment_id)
        .bind(port)
        .execute(pool)
        .await
        .expect("insert container");
        environment_id
    }

    async fn pool_with_app_and_domain(app_id: &str) -> sqlx::SqlitePool {
        let pool = pool_with_environment(app_id).await;
        sqlx::query("DELETE FROM environments WHERE id = 'env-prod'")
            .execute(&pool)
            .await
            .expect("clear placeholder environment");
        sqlx::query(
            "INSERT INTO domains (id, app_id, domain, created_at) \
             VALUES ('d-1', ?1, 'example.com', CURRENT_TIMESTAMP)",
        )
        .bind(app_id)
        .execute(&pool)
        .await
        .expect("insert domain");
        pool
    }

    #[tokio::test]
    async fn environment_vhosts_are_derived_from_the_database() {
        let pool = pool_with_app_and_domain("app-1").await;
        let production = seed_environment(&pool, "app-1", "production", true, 3000).await;
        seed_environment(&pool, "app-1", "staging", false, 3100).await;

        let desired = DesiredAppConfig {
            environment_id: &production,
            domains: &[String::from("example.com")],
            upstreams: &[Upstream {
                host: "127.0.0.1".to_string(),
                port: 3000,
            }],
            tls: false,
            auth: None,
            maintenance: false,
            maintenance_message: None,
            redirects: &[],
        };

        let vhosts = super::build_vhosts(&pool, Some("apps.test"), None, "app-1", "demo", &desired)
            .await
            .expect("vhosts");

        // Two environment vhosts plus one per seeded deployment.
        assert_eq!(vhosts.len(), 4);
        let staging = vhosts
            .iter()
            .find(|vhost| vhost.key == "demo-staging")
            .expect("staging vhost");
        assert_eq!(
            staging.domains,
            vec![String::from("demo-staging.apps.test")],
            "environment hostname is derived from the app, slug, and global domain"
        );
        assert_eq!(
            staging.upstreams.iter().map(|u| u.port).collect::<Vec<_>>(),
            vec![3100],
            "environment vhost must serve its own replica"
        );
        assert!(
            staging.cert.is_none(),
            "a generated hostname has no certificate until one is issued"
        );
    }

    #[tokio::test]
    async fn a_deploys_upstreams_never_land_in_another_environments_vhost() {
        let pool = pool_with_app_and_domain("app-1").await;
        seed_environment(&pool, "app-1", "production", true, 3000).await;
        let staging = seed_environment(&pool, "app-1", "staging", false, 3100).await;

        // A staging deploy passes the staging environment with the replica it
        // just started; production must still describe production.
        let desired = DesiredAppConfig {
            environment_id: &staging,
            domains: &[String::from("demo-staging.apps.test")],
            upstreams: &[Upstream {
                host: "127.0.0.1".to_string(),
                port: 9999,
            }],
            tls: false,
            auth: None,
            maintenance: false,
            maintenance_message: None,
            redirects: &[],
        };

        let vhosts = super::build_vhosts(&pool, Some("apps.test"), None, "app-1", "demo", &desired)
            .await
            .expect("vhosts");

        let production = vhosts
            .iter()
            .find(|vhost| vhost.key == "demo")
            .expect("production vhost");
        assert_eq!(
            production
                .upstreams
                .iter()
                .map(|u| u.port)
                .collect::<Vec<_>>(),
            vec![3000],
            "production must keep serving production's replica"
        );
        assert_eq!(
            production.domains,
            vec![String::from("example.com")],
            "production keeps the app's own domains"
        );

        let staging_vhost = vhosts
            .iter()
            .find(|vhost| vhost.key == "demo-staging")
            .expect("staging vhost");
        assert_eq!(
            staging_vhost
                .upstreams
                .iter()
                .map(|u| u.port)
                .collect::<Vec<_>>(),
            vec![9999],
            "staging serves the replica the caller reported"
        );
    }

    #[tokio::test]
    async fn each_retained_deployment_gets_its_own_hostname() {
        let pool = pool_with_app_and_domain("app-1").await;
        let production = seed_environment(&pool, "app-1", "production", true, 3000).await;
        seed_environment(&pool, "app-1", "staging", false, 3100).await;

        // A retained predecessor: no longer the environment's live deployment,
        // but its containers are still running and its URL must still work.
        let retained = "11111111-2222-3333-4444-555555555555";
        sqlx::query(
            "INSERT INTO deployments (id, app_id, environment_id, status, builder, image_tag, created_at) \
             VALUES (?1, 'app-1', ?2, 'rolled_back', 'dockerfile', 'deku/x:2', ?3)",
        )
        .bind(retained)
        .bind(&production)
        .bind((chrono::Utc::now() + chrono::Duration::seconds(1)).to_rfc3339())
        .execute(&pool)
        .await
        .expect("insert predecessor");
        sqlx::query(
            "INSERT INTO containers (id, app_id, deployment_id, process_type, status, host_port, created_at) \
             VALUES ('c-old', 'app-1', ?1, 'web', 'running', 3001, CURRENT_TIMESTAMP)",
        )
        .bind(retained)
        .execute(&pool)
        .await
        .expect("insert predecessor container");

        let desired = DesiredAppConfig {
            environment_id: &production,
            domains: &[String::from("example.com")],
            upstreams: &[Upstream {
                host: "127.0.0.1".to_string(),
                port: 3000,
            }],
            tls: false,
            auth: None,
            maintenance: false,
            maintenance_message: None,
            redirects: &[],
        };

        let vhosts = super::build_vhosts(&pool, Some("apps.test"), None, "app-1", "demo", &desired)
            .await
            .expect("vhosts");

        let retained_vhost = vhosts
            .iter()
            .find(|vhost| vhost.key.ends_with(retained))
            .expect("a retained deployment keeps a vhost");
        assert_eq!(
            retained_vhost.domains,
            vec![String::from("demo-production-11111111.apps.test")],
            "the hostname carries the app, the environment, and a short deployment id"
        );
        assert_eq!(
            retained_vhost
                .upstreams
                .iter()
                .map(|upstream| upstream.port)
                .collect::<Vec<_>>(),
            vec![3001],
            "a per-deployment vhost serves only that deployment's replica"
        );
        assert!(
            retained_vhost.key.ends_with(retained),
            "the vhost key keeps the whole id, so upstream and log names cannot collide"
        );

        // The environment's own stable vhost still points at the live replica.
        let environment_vhost = vhosts
            .iter()
            .find(|vhost| vhost.key == "demo")
            .expect("the production vhost");
        assert_eq!(environment_vhost.domains, vec![String::from("example.com")]);
        assert_eq!(
            environment_vhost
                .upstreams
                .iter()
                .map(|upstream| upstream.port)
                .collect::<Vec<_>>(),
            vec![3000]
        );
    }

    async fn pool_without_domains(app_id: &str) -> sqlx::SqlitePool {
        let pool = pool_with_app_and_domain(app_id).await;
        sqlx::query("DELETE FROM domains WHERE app_id = ?1")
            .bind(app_id)
            .execute(&pool)
            .await
            .expect("clear domains");
        pool
    }

    #[tokio::test]
    async fn a_domain_less_app_is_served_at_a_production_hostname() {
        let pool = pool_without_domains("app-1").await;
        let production = seed_environment(&pool, "app-1", "production", true, 3000).await;

        let desired = DesiredAppConfig {
            environment_id: &production,
            domains: &[],
            upstreams: &[Upstream {
                host: "127.0.0.1".to_string(),
                port: 3000,
            }],
            tls: false,
            auth: None,
            maintenance: false,
            maintenance_message: None,
            redirects: &[],
        };

        let vhosts = super::build_vhosts(&pool, Some("apps.test"), None, "app-1", "demo", &desired)
            .await
            .expect("vhosts");

        let served = vhosts
            .iter()
            .find(|vhost| vhost.key == "demo")
            .expect("production vhost");
        assert_eq!(
            served.domains,
            vec![String::from("demo-production.apps.test")],
            "without a domain of its own, production serves its environment hostname"
        );
        assert!(
            !vhosts.iter().any(|vhost| vhost.domains.is_empty()),
            "no vhost is written that has nothing to route on"
        );
    }

    #[tokio::test]
    async fn a_domain_less_app_lists_its_production_hostname() {
        let pool = pool_without_domains("app-1").await;
        seed_environment(&pool, "app-1", "production", true, 3000).await;

        let hostnames = super::derived_hostnames(&pool, "app-1", "demo", Some("apps.test"))
            .await
            .expect("hostnames");
        let names: Vec<&str> = hostnames
            .iter()
            .map(|entry| entry.hostname.as_str())
            .collect();

        assert!(
            names.contains(&"demo-production.apps.test"),
            "the proxy serves this hostname, so the view has to report it: {names:?}"
        );
    }

    #[tokio::test]
    async fn derived_hostnames_cover_environments_and_retained_deployments() {
        let pool = pool_with_app_and_domain("app-1").await;
        seed_environment(&pool, "app-1", "production", true, 3000).await;
        seed_environment(&pool, "app-1", "staging", false, 3100).await;

        let hostnames = super::derived_hostnames(&pool, "app-1", "demo", Some("apps.test"))
            .await
            .expect("hostnames");
        let names: Vec<&str> = hostnames
            .iter()
            .map(|entry| entry.hostname.as_str())
            .collect();

        // Production is reached at the app's own domains, so it has no derived
        // environment hostname; a per-deployment URL exists for every environment.
        assert!(
            !names
                .iter()
                .any(|name| name.starts_with("demo-production.")),
            "production must not claim a derived environment hostname: {names:?}"
        );
        assert!(names.contains(&"demo-staging.apps.test"), "{names:?}");
        assert!(
            names
                .iter()
                .any(|name| name.starts_with("demo-production-") && name.ends_with(".apps.test")),
            "production deployments keep their own URLs: {names:?}"
        );

        let environment = hostnames
            .iter()
            .find(|entry| entry.hostname == "demo-staging.apps.test")
            .expect("the staging hostname");
        assert_eq!(environment.environment, "staging");
        assert!(environment.deployment_id.is_none());

        let preview = hostnames
            .iter()
            .find(|entry| entry.deployment_id.is_some())
            .expect("a per-deployment hostname");
        assert!(
            preview
                .hostname
                .contains(&preview.deployment_id.clone().expect("id")[..8]),
            "a deployment hostname names its deployment: {preview:?}"
        );
    }

    #[tokio::test]
    async fn an_environment_that_serves_nothing_is_not_listed() {
        let pool = pool_with_app_and_domain("app-1").await;
        seed_environment(&pool, "app-1", "production", true, 3000).await;
        // Staging exists but has never been deployed to.
        sqlx::query(
            "INSERT INTO environments (id, app_id, name, slug, is_production, created_at) \
             VALUES ('env-staging', 'app-1', 'staging', 'staging', 0, CURRENT_TIMESTAMP)",
        )
        .execute(&pool)
        .await
        .expect("insert staging");

        let hostnames = super::derived_hostnames(&pool, "app-1", "demo", Some("apps.test"))
            .await
            .expect("hostnames");
        assert!(
            hostnames.iter().all(|entry| entry.environment != "staging"),
            "a hostname with nothing behind it must not be reported: {hostnames:?}"
        );
    }

    #[tokio::test]
    async fn derived_hostnames_are_empty_without_a_global_domain() {
        let pool = pool_with_app_and_domain("app-1").await;
        seed_environment(&pool, "app-1", "production", true, 3000).await;

        let hostnames = super::derived_hostnames(&pool, "app-1", "demo", None)
            .await
            .expect("hostnames");
        assert!(
            hostnames.is_empty(),
            "no domain means no hostname to route on"
        );
    }

    #[tokio::test]
    async fn no_environment_vhost_without_a_global_domain() {
        let pool = pool_with_app_and_domain("app-1").await;
        let production = seed_environment(&pool, "app-1", "production", true, 3000).await;
        seed_environment(&pool, "app-1", "staging", false, 3100).await;

        let desired = DesiredAppConfig {
            environment_id: &production,
            domains: &[String::from("example.com")],
            upstreams: &[Upstream {
                host: "127.0.0.1".to_string(),
                port: 3000,
            }],
            tls: false,
            auth: None,
            maintenance: false,
            maintenance_message: None,
            redirects: &[],
        };

        let vhosts = super::build_vhosts(&pool, None, None, "app-1", "demo", &desired)
            .await
            .expect("vhosts");

        assert_eq!(
            vhosts.len(),
            1,
            "without a global domain there is no name to route an environment on"
        );
        assert_eq!(vhosts[0].key, "demo");
    }

    #[test]
    fn a_global_domain_is_enough_to_have_something_to_route() {
        // The deploy output names an environment hostname for any app under the
        // global domain, so the proxy has to be configured for it even when the
        // app has no domain of its own.
        assert!(super::has_routable_hosts(&[], Some("apps.test")));
        assert!(super::has_routable_hosts(
            &[String::from("example.com")],
            None
        ));
        assert!(super::has_routable_hosts(
            &[String::from("example.com")],
            Some("apps.test")
        ));
        // Nothing to route on: no domain and no global domain.
        assert!(!super::has_routable_hosts(&[], None));
        // A global domain that is only whitespace is no global domain, which is
        // the same rule the hostname helpers apply.
        assert!(!super::has_routable_hosts(&[], Some("   ")));
    }

    #[tokio::test]
    async fn a_derived_hostname_serves_the_wildcard_once_it_is_issued() {
        let pool = pool_with_app_and_domain("app-1").await;
        let production = seed_environment(&pool, "app-1", "production", true, 3000).await;
        seed_environment(&pool, "app-1", "staging", false, 3100).await;

        let desired = DesiredAppConfig {
            environment_id: &production,
            domains: &[String::from("example.com")],
            upstreams: &[Upstream {
                host: "127.0.0.1".to_string(),
                port: 3000,
            }],
            tls: true,
            auth: None,
            maintenance: false,
            maintenance_message: None,
            redirects: &[],
        };

        let certs = tempfile::tempdir().expect("tempdir should create");
        let acme = crate::config::AcmeConfig {
            enabled: true,
            wildcard: true,
            client_path: certs.path().to_path_buf(),
            ..crate::config::AcmeConfig::default()
        };

        // Before Angie has obtained the certificate, a derived hostname is
        // served over HTTP alone. Naming a certificate that is not there would
        // stop the whole configuration from loading, taking every app with it.
        let vhosts = super::build_vhosts(
            &pool,
            Some("apps.test"),
            Some(&acme),
            "app-1",
            "demo",
            &desired,
        )
        .await
        .expect("vhosts");
        let staging = vhosts
            .iter()
            .find(|vhost| vhost.key == "demo-staging")
            .expect("staging vhost");
        assert!(
            staging.cert.is_none(),
            "no certificate has been issued yet, so there is none to serve"
        );

        // Production serves the certificate for its own domains, which is a
        // different one entirely.
        let served = vhosts
            .iter()
            .find(|vhost| vhost.key == "demo")
            .expect("production vhost");
        assert_eq!(
            served.cert,
            Some(super::writer::CertSource::File {
                cert: super::cert_path("demo"),
                key: super::key_path("demo"),
            })
        );

        // A request that failed leaves an empty certificate file behind. Serving
        // it would fail every handshake, so the hostnames stay on HTTP.
        let issued = acme.client_path.join("deku_wildcard");
        std::fs::create_dir_all(&issued).expect("the client directory should create");
        std::fs::write(issued.join("certificate.pem"), "").expect("the empty file should write");
        let vhosts = super::build_vhosts(
            &pool,
            Some("apps.test"),
            Some(&acme),
            "app-1",
            "demo",
            &desired,
        )
        .await
        .expect("vhosts");
        assert!(
            vhosts
                .iter()
                .find(|vhost| vhost.key == "demo-staging")
                .expect("staging vhost")
                .cert
                .is_none(),
            "an empty certificate file is a failed request, not an issued certificate"
        );

        // Once the client has a certificate, the same hostnames serve it.
        std::fs::write(
            issued.join("certificate.pem"),
            "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n",
        )
        .expect("the certificate should write");

        let vhosts = super::build_vhosts(
            &pool,
            Some("apps.test"),
            Some(&acme),
            "app-1",
            "demo",
            &desired,
        )
        .await
        .expect("vhosts");
        let staging = vhosts
            .iter()
            .find(|vhost| vhost.key == "demo-staging")
            .expect("staging vhost");
        assert_eq!(
            staging.cert,
            Some(super::writer::CertSource::Acme {
                client: crate::acme::file::WILDCARD_CLIENT.to_string(),
            }),
            "an environment hostname serves the wildcard once it is issued"
        );
    }

    fn tls_entry(
        domain: &str,
        mode: crate::acme::domains::TlsMode,
        state: crate::acme::domains::CertState,
    ) -> crate::acme::domains::DomainTls {
        crate::acme::domains::DomainTls {
            domain_id: format!("id-{domain}"),
            app_id: "app-1".to_string(),
            domain: domain.to_string(),
            mode,
            state,
            details: None,
            failures: 0,
            expires_at: None,
            checked_at: None,
            next_retry_at: None,
            observed_run: None,
        }
    }

    fn issue(acme: &crate::config::AcmeConfig, client: &str) {
        let dir = acme.client_path.join(client);
        std::fs::create_dir_all(&dir).expect("client dir");
        std::fs::write(
            dir.join("certificate.pem"),
            "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n",
        )
        .expect("certificate");
    }

    #[test]
    fn without_certificate_features_production_renders_as_before() {
        let domains = vec![
            "shop.example.com".to_string(),
            "www.shop.example.com".to_string(),
        ];
        let groups = super::plan_production_domains(&domains, &[], false, "shop", None, None);
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].domains, domains);
        assert!(groups[0].cert.is_none() && groups[0].acme_client.is_none());

        let groups = super::plan_production_domains(&domains, &[], true, "shop", None, None);
        assert_eq!(
            groups.len(),
            1,
            "an app with HTTPS on serves every domain its files"
        );
        assert!(matches!(
            groups[0].cert,
            Some(super::writer::CertSource::File { .. })
        ));
    }

    #[test]
    fn each_domain_is_served_from_where_its_certificate_comes_from() {
        use crate::acme::domains::{client_name, CertState, TlsMode};

        let certs = tempfile::tempdir().expect("tempdir");
        let acme = crate::config::AcmeConfig {
            enabled: true,
            custom_domains: true,
            wildcard: true,
            client_path: certs.path().to_path_buf(),
            ..crate::config::AcmeConfig::default()
        };
        issue(&acme, crate::acme::file::WILDCARD_CLIENT);
        issue(&acme, &client_name("active.shop.test"));

        let domains: Vec<String> = [
            "active.shop.test",
            "issuing.shop.test",
            "waiting.shop.test",
            "legacy.shop.test",
            "docs.example.com",
        ]
        .iter()
        .map(ToString::to_string)
        .collect();
        let tls = vec![
            tls_entry("active.shop.test", TlsMode::Auto, CertState::Active),
            tls_entry("issuing.shop.test", TlsMode::Auto, CertState::Issuing),
            tls_entry("waiting.shop.test", TlsMode::Auto, CertState::Pending),
            tls_entry("legacy.shop.test", TlsMode::Manual, CertState::Manual),
            tls_entry("docs.example.com", TlsMode::Auto, CertState::Pending),
        ];

        let groups = super::plan_production_domains(
            &domains,
            &tls,
            true,
            "shop",
            Some("example.com"),
            Some(&acme),
        );
        let group_of = |domain: &str| {
            groups
                .iter()
                .find(|group| group.domains.iter().any(|d| d == domain))
                .unwrap_or_else(|| panic!("{domain} is not served"))
                .clone()
        };

        let active = group_of("active.shop.test");
        assert_eq!(
            active.domains.len(),
            1,
            "a domain with its own client is alone in its vhost"
        );
        assert_eq!(
            active.cert,
            Some(super::writer::CertSource::Acme {
                client: client_name("active.shop.test")
            })
        );

        let issuing = group_of("issuing.shop.test");
        assert_eq!(issuing.acme_client, Some(client_name("issuing.shop.test")));
        assert!(
            issuing.cert.is_none(),
            "nothing issued yet, so it stays on HTTP"
        );

        assert!(
            matches!(
                group_of("legacy.shop.test").cert,
                Some(super::writer::CertSource::File { .. })
            ),
            "an installed certificate keeps being served"
        );
        assert!(
            matches!(
                group_of("waiting.shop.test").cert,
                Some(super::writer::CertSource::File { .. })
            ),
            "an app with HTTPS on keeps its files for a domain Angie is not working on"
        );
        assert_eq!(
            group_of("docs.example.com").cert,
            Some(super::writer::CertSource::Acme {
                client: crate::acme::file::WILDCARD_CLIENT.to_string()
            }),
            "a name the wildcard covers uses it instead of requesting another"
        );
    }

    #[test]
    fn a_domain_that_keeps_failing_keeps_its_client_but_turns_it_off() {
        use crate::acme::domains::{client_name, CertState, TlsMode};

        let certs = tempfile::tempdir().expect("tempdir");
        let acme = crate::config::AcmeConfig {
            enabled: true,
            custom_domains: true,
            client_path: certs.path().to_path_buf(),
            ..crate::config::AcmeConfig::default()
        };
        let domains = vec!["broken.shop.test".to_string(), "fine.shop.test".to_string()];
        let tls = vec![
            tls_entry("broken.shop.test", TlsMode::Auto, CertState::Failed),
            tls_entry("fine.shop.test", TlsMode::Auto, CertState::Issuing),
        ];
        let groups =
            super::plan_production_domains(&domains, &tls, false, "shop", None, Some(&acme));
        let vhosts: Vec<_> = groups
            .into_iter()
            .map(|group| super::writer::VhostConfig {
                key: "shop".to_string(),
                domains: group.domains,
                upstreams: Vec::new(),
                cert: group.cert,
                acme_client: group.acme_client,
            })
            .collect();

        let clients = super::acme_clients_for(&vhosts, &tls, Some(&acme));
        let broken = clients
            .iter()
            .find(|client| client.name == client_name("broken.shop.test"))
            .expect("the failing domain keeps its client, so its vhost stays valid");
        assert!(!broken.enabled, "but reloads must stop requesting for it");
        assert!(
            clients
                .iter()
                .find(|client| client.name == client_name("fine.shop.test"))
                .expect("client")
                .enabled
        );
        assert!(
            clients
                .iter()
                .all(|client| client.account_key == crate::acme::domains::account_key_path(&acme)),
            "every client shares one account"
        );
    }

    #[test]
    fn the_wildcard_covers_its_domain_and_one_label_below() {
        assert!(super::covered_by_wildcard("example.com", "example.com"));
        assert!(super::covered_by_wildcard(
            "shop.example.com",
            "example.com"
        ));
        assert!(!super::covered_by_wildcard(
            "www.shop.example.com",
            "example.com"
        ));
        assert!(!super::covered_by_wildcard("badexample.com", "example.com"));
    }

    fn write_executable(path: &std::path::Path, body: &str) {
        std::fs::write(path, body).expect("script should write");
        let mut perms = std::fs::metadata(path)
            .expect("metadata should load")
            .permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(path, perms).expect("permissions should set");
    }

    #[tokio::test]
    async fn restores_previous_config_when_reload_fails() {
        let _guard = env_lock().lock().await;
        let temp = tempfile::tempdir().expect("tempdir should create");
        let conf_dir = temp.path().join("conf");
        std::fs::create_dir_all(&conf_dir).expect("conf dir should create");

        let bin_dir = temp.path().join("bin");
        std::fs::create_dir_all(&bin_dir).expect("bin dir should create");
        let angie = bin_dir.join("angie");
        write_executable(&angie, "#!/bin/sh\nexit 1\n");

        let pid_path = temp.path().join("angie.pid");
        std::fs::write(&pid_path, "123\n").expect("pid file should write");

        std::env::set_var("DEKU_ANGIE_BIN", &angie);
        std::env::set_var("DEKU_ANGIE_PID_PATH", &pid_path);

        let previous = b"previous config\n";
        write_raw_app_config(&conf_dir, "demo", previous).expect("previous config should write");

        let pool = pool_with_environment("app-1").await;
        let upstreams = vec![Upstream {
            host: "127.0.0.1".to_string(),
            port: 8080,
        }];
        let domains = vec![String::from("example.com")];
        let result = apply_app_config(
            &pool,
            &conf_dir,
            None,
            None,
            "app-1",
            "demo",
            Some(DesiredAppConfig {
                environment_id: "env-prod",
                domains: &domains,
                upstreams: &upstreams,
                tls: false,
                auth: None,
                maintenance: false,
                maintenance_message: None,
                redirects: &[],
            }),
        )
        .await;

        assert!(result.is_err(), "apply should fail when validation fails");
        let restored = std::fs::read(app_config_path(&conf_dir, "demo"))
            .expect("config should still exist after rollback");
        assert_eq!(restored, previous, "previous config should be restored");

        std::env::remove_var("DEKU_ANGIE_BIN");
        std::env::remove_var("DEKU_ANGIE_PID_PATH");
    }
}
