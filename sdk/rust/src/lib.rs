//! Connects an [axum] backend to AdminGate.
//!
//! ```no_run
//! use admingate::{Gate, User};
//! use axum::routing::{get, post};
//! use std::net::SocketAddr;
//!
//! async fn list_orders() -> &'static str { "[]" }
//! async fn approve(user: User) -> String { format!("approved by {}", user.name) }
//!
//! #[tokio::main]
//! async fn main() -> std::io::Result<()> {
//!     let app = Gate::new("orders") // the code the system has in AdminGate
//!         .perm("order:view", "View orders")
//!         .perm("refund:approve", "Approve refunds")
//!         .route("/orders", "order:view", get(list_orders))
//!         .route("/refunds/{id}/approve", "refund:approve", post(approve))
//!         .into_router();
//!     let listener = tokio::net::TcpListener::bind("0.0.0.0:9000").await?;
//!     axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await
//! }
//! ```
//!
//! AdminGate signs in the users and forwards their requests with a signed identity. This crate checks it, so a
//! request that did not come through AdminGate, or was meant for another system, is refused.
//!
//! Set `ADMINGATE_URL` to where the backend reaches AdminGate, such as `http://admingate:8080`. To develop without
//! AdminGate set `ADMINGATE_DEV` instead: `all` makes you an admin, `order:view,refund:approve` a user with just
//! these permissions. Only requests made directly on this machine are then answered, which is what
//! `into_make_service_with_connect_info` is for.
#![forbid(unsafe_code)]

use std::{
    collections::HashMap,
    convert::Infallible,
    net::SocketAddr,
    pin::Pin,
    sync::{Arc, RwLock},
    task::{Context, Poll},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use axum::{
    Json, Router,
    extract::{ConnectInfo, FromRequestParts, OptionalFromRequestParts, Request},
    http::{StatusCode, header::CACHE_CONTROL, request::Parts},
    response::{IntoResponse, Response},
    routing::{MethodRouter, get},
};
use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD as B64};
use ring::signature::{ED25519, UnparsedPublicKey};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::json;
use tower_layer::Layer;
use tower_service::Service;

#[cfg(test)]
mod tests;

/// In place of a permission: everyone who may enter the system.
pub const SIGNED_IN: &str = "@signed-in";
/// In place of a permission: everyone, even requests that do not come through AdminGate.
pub const PUBLIC: &str = "@public";

const HEADER: &str = "x-admingate-user";
const LEEWAY: i64 = 30; // seconds; clocks differ

/// Who a request comes from. Take it as an argument of a handler, on a [`PUBLIC`] route as `Option<User>`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct User {
    /// Never changes.
    pub id: String,
    pub username: String,
    pub name: String,
    /// Holds every permission of the system.
    pub admin: bool,
    /// Of everyone else.
    pub perms: Vec<String>,
}

impl User {
    /// Whether the user holds a permission.
    pub fn can(&self, perm: &str) -> bool {
        self.admin || self.perms.iter().any(|p| p == perm)
    }
}

impl<S: Send + Sync> FromRequestParts<S> for User {
    type Rejection = Response;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Response> {
        parts.extensions.get().cloned().ok_or_else(|| {
            answer(
                StatusCode::INTERNAL_SERVER_ERROR,
                "no_user",
                "this route does not go through the gate: name a permission or SIGNED_IN, or take Option<User>",
            )
        })
    }
}

impl<S: Send + Sync> OptionalFromRequestParts<S> for User {
    type Rejection = Infallible;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Option<Self>, Infallible> {
        Ok(parts.extensions.get().cloned())
    }
}

#[derive(Clone, Serialize)]
struct Permission {
    code: String,
    name: String,
}

/// The routes of a backend with who may use them. Declare the permissions first, then the routes.
///
/// Mistakes such as a permission that was not declared panic, so that a typo stops the program at the start and does
/// not wait for a user to find it.
pub struct Gate<S = ()> {
    auth: Arc<Auth>,
    perms: Vec<Permission>,
    router: Router<S>,
}

impl<S: Clone + Send + Sync + 'static> Gate<S> {
    /// The gate of the system with this code, the one it has in AdminGate.
    ///
    /// # Panics
    /// If the environment names neither `ADMINGATE_URL` nor `ADMINGATE_DEV`, or both.
    pub fn new(app: &str) -> Self {
        let var = |name| std::env::var(name).unwrap_or_default();
        Self::with(app, &var("ADMINGATE_URL"), &var("ADMINGATE_DEV"))
    }

    fn with(app: &str, url: &str, dev: &str) -> Self {
        let dev = match (dev, url) {
            ("", "") => panic!(
                "admingate: set ADMINGATE_URL to the address of AdminGate, or ADMINGATE_DEV=all to develop without it"
            ),
            ("", _) => None,
            (_, "") => {
                let admin = matches!(dev, "all" | "1" | "true");
                let perms = if admin {
                    vec![]
                } else {
                    dev.split([',', ' ']).filter(|p| !p.is_empty()).map(Into::into).collect()
                };
                Some(User { id: "0".into(), username: "dev".into(), name: "Developer".into(), admin, perms })
            }
            _ => panic!(
                "admingate: ADMINGATE_DEV and ADMINGATE_URL are both set; ADMINGATE_DEV is for your own machine only"
            ),
        };
        let auth = Auth {
            app: app.into(),
            url: url.trim_end_matches('/').into(),
            dev,
            keys: RwLock::default(),
            asked: tokio::sync::Mutex::default(),
        };
        Self { auth: Arc::new(auth), perms: vec![], router: Router::new() }
    }

    /// Declares a permission. The admins of the system put it into roles by its name.
    pub fn perm(mut self, code: &str, name: &str) -> Self {
        // What AdminGate takes.
        let fits = code.len() <= 100
            && code.starts_with(|c: char| c.is_ascii_alphanumeric())
            && code.chars().all(|c| c.is_ascii_alphanumeric() || "_.:/-".contains(c));
        assert!(fits, "admingate: permission {code:?}: a code is letters, digits and _ . : / -, at most 100");
        assert!(!self.knows(code), "admingate: permission {code} is declared twice");
        self.perms.push(Permission { code: code.into(), name: name.into() });
        self
    }

    fn knows(&self, code: &str) -> bool {
        self.perms.iter().any(|p| p.code == code)
    }

    /// Adds a route, as [`Router::route`] does, and who may use it: the holders of a permission, [`SIGNED_IN`] or
    /// [`PUBLIC`]. Where the methods of a path need different permissions, add it once for each.
    pub fn route(mut self, path: &str, perm: &str, methods: MethodRouter<S>) -> Self {
        // Not route_layer: it would leave out the handler of any(), which is a fallback.
        let methods = methods.layer(self.require(perm));
        self.router = self.router.route(path, methods);
        self
    }

    /// The check of [`Gate::route`] for a [`Router`] of your own, see [`Gate::wrap`]: `.layer(gate.require("order:view"))`
    /// on one route, or on a router with several.
    ///
    /// On a single route use `layer`, not `route_layer`, which leaves out the handler of [`any`](axum::routing::any).
    pub fn require(&self, perm: &str) -> Require {
        let need = match perm {
            PUBLIC => Need::Nothing,
            SIGNED_IN => Need::SignedIn,
            _ => {
                assert!(self.knows(perm), "admingate: permission {perm:?} is asked for, but not declared with perm()");
                Need::Perm(perm.into())
            }
        };
        Require { auth: self.auth.clone(), need }
    }

    /// The router with these routes, and the two under `/_admingate/` that AdminGate and the frontend use.
    pub fn into_router(self) -> Router<S> {
        let signed_in = self.require(SIGNED_IN);
        let manifest = json!({ "app": self.auth.app, "perms": self.perms });
        let own = Router::new()
            .route("/_admingate/me", get(async |user: User| reply(StatusCode::OK, user)))
            .route("/_admingate/manifest", get(async move || reply(StatusCode::OK, manifest)))
            .layer(signed_in);
        self.router.merge(own)
    }

    /// Puts the gate around a router that is there already: only requests with a valid identity reach it. Which
    /// permission a route takes is then up to the backend, see [`Gate::require`] and [`User::can`]; without either,
    /// a route is open to everyone who may enter the system. Merge what is for everybody, such as a health check, into
    /// the result.
    pub fn wrap(self, app: Router<S>) -> Router<S> {
        app.layer(self.require(SIGNED_IN)).merge(self.into_router())
    }
}

// ---- the check, as a tower layer ----

#[derive(Clone)]
enum Need {
    Nothing,
    SignedIn,
    Perm(Arc<str>),
}

/// The layer that [`Gate::require`] makes.
#[derive(Clone)]
pub struct Require {
    auth: Arc<Auth>,
    need: Need,
}

impl<I> Layer<I> for Require {
    type Service = Guarded<I>;

    fn layer(&self, inner: I) -> Guarded<I> {
        Guarded { gate: self.clone(), inner }
    }
}

/// A service behind [`Require`].
#[derive(Clone)]
pub struct Guarded<I> {
    gate: Require,
    inner: I,
}

impl<I> Service<Request> for Guarded<I>
where
    I: Service<Request, Response = Response> + Clone + Send + 'static,
    I::Future: Send,
{
    type Response = Response;
    type Error = I::Error;
    type Future = Pin<Box<dyn Future<Output = Result<Response, I::Error>> + Send>>;

    fn poll_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), I::Error>> {
        self.inner.poll_ready(cx)
    }

    fn call(&mut self, request: Request) -> Self::Future {
        let next = self.inner.clone();
        let mut inner = std::mem::replace(&mut self.inner, next); // the one that is ready
        let gate = self.gate.clone();
        Box::pin(async move {
            let (mut parts, body) = request.into_parts();
            match gate.check(&mut parts).await {
                Ok(()) => inner.call(Request::from_parts(parts, body)).await,
                Err(refusal) => Ok(refusal.into_response()),
            }
        })
    }
}

impl Require {
    async fn check(&self, parts: &mut Parts) -> Result<(), Refusal> {
        if let Need::Nothing = self.need {
            return Ok(());
        }
        if parts.extensions.get::<User>().is_none() {
            let user = self.auth.user(parts).await?;
            parts.extensions.insert(user);
        }
        match &self.need {
            Need::Perm(perm) if !parts.extensions.get::<User>().is_some_and(|u| u.can(perm)) => {
                Err(Refusal::Forbidden(perm.clone()))
            }
            _ => Ok(()),
        }
    }
}

#[derive(Debug)]
enum Refusal {
    Unauthenticated(String),
    Forbidden(Arc<str>),
    Unreachable(String),
}

fn invalid() -> Refusal {
    Refusal::Unauthenticated("no valid identity from AdminGate".into())
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        match self {
            Self::Unauthenticated(why) => answer(StatusCode::UNAUTHORIZED, "unauthenticated", &why),
            Self::Forbidden(perm) => answer(StatusCode::FORBIDDEN, "forbidden", &format!("missing permission {perm}")),
            Self::Unreachable(why) => answer(StatusCode::SERVICE_UNAVAILABLE, "admingate_unreachable", &why),
        }
    }
}

fn reply(status: StatusCode, body: impl Serialize) -> Response {
    (status, [(CACHE_CONTROL, "no-store")], Json(body)).into_response()
}

fn answer(status: StatusCode, code: &str, message: &str) -> Response {
    reply(status, json!({ "error": code, "message": message }))
}

// ---- the signed identity: a JWT, EdDSA ----

type Keys = HashMap<String, Vec<u8>>;

struct Auth {
    app: String,
    url: String,
    dev: Option<User>,
    keys: RwLock<Option<Arc<Keys>>>,
    /// When AdminGate was asked for its keys. Locked while asking; requests with a known one do not wait for it.
    asked: tokio::sync::Mutex<Option<Instant>>,
}

#[derive(Deserialize)]
struct Head {
    alg: String,
    #[serde(default)]
    kid: String,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Claims {
    iss: String,
    aud: String,
    sub: String,
    exp: i64,
    username: String,
    name: String,
    admin: bool,
    perms: Option<Vec<String>>,
}

impl Auth {
    async fn user(&self, parts: &Parts) -> Result<User, Refusal> {
        let Some(dev) = &self.dev else {
            let token = parts.headers.get(HEADER).and_then(|v| v.to_str().ok()).unwrap_or_default();
            return self.verify(token).await;
        };
        // Anything that came through a proxy did not come from the developer.
        let refuse = |why: &str| Err(Refusal::Unauthenticated(format!("ADMINGATE_DEV is set: {why}")));
        match parts.extensions.get::<ConnectInfo<SocketAddr>>() {
            None => {
                return refuse(
                    "serve the app with into_make_service_with_connect_info::<SocketAddr>(), to tell where requests come from",
                );
            }
            Some(ConnectInfo(from)) if !from.ip().to_canonical().is_loopback() => {
                return refuse("only requests from this machine are answered");
            }
            _ => {}
        }
        if [HEADER, "x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded", "via"]
            .iter()
            .any(|h| parts.headers.contains_key(*h))
        {
            return refuse("forwarded requests are refused, set ADMINGATE_URL instead");
        }
        Ok(dev.clone())
    }

    async fn verify(&self, token: &str) -> Result<User, Refusal> {
        let (signed, signature) = token.rsplit_once('.').ok_or_else(invalid)?;
        let (head, claims) = signed.split_once('.').ok_or_else(invalid)?;
        let head: Head = unpack(head).ok_or_else(invalid)?;
        if head.alg != "EdDSA" {
            return Err(invalid());
        }
        let key = self.key(&head.kid).await?;
        let signature = B64.decode(signature).map_err(|_| invalid())?;
        UnparsedPublicKey::new(&ED25519, key).verify(signed.as_bytes(), &signature).map_err(|_| invalid())?;
        let c: Claims = unpack(claims).ok_or_else(invalid)?;
        if c.iss != "admingate" || c.sub.is_empty() {
            return Err(invalid());
        }
        if c.aud != self.app {
            return Err(Refusal::Unauthenticated(format!(
                "this identity is for the system {:?}, this backend is {:?}",
                c.aud, self.app
            )));
        }
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(i64::MAX, |d| d.as_secs() as i64);
        if now > c.exp.saturating_add(LEEWAY) {
            return Err(Refusal::Unauthenticated("the identity has expired; check the clocks of both machines".into()));
        }
        Ok(User { id: c.sub, username: c.username, name: c.name, admin: c.admin, perms: c.perms.unwrap_or_default() })
    }

    /// AdminGate's public key, asked for when the id is new, at most once every 5 s.
    async fn key(&self, kid: &str) -> Result<Vec<u8>, Refusal> {
        let known = || self.keys.read().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(key) = known().and_then(|k| k.get(kid).cloned()) {
            return Ok(key);
        }
        let mut asked = self.asked.lock().await;
        let keys = known(); // another request may have asked meanwhile
        if let Some(key) = keys.as_ref().and_then(|k| k.get(kid)) {
            return Ok(key.clone());
        }
        if asked.is_some_and(|at| at.elapsed() < Duration::from_secs(5)) {
            return Err(if keys.is_some() {
                invalid()
            } else {
                Refusal::Unreachable("cannot read the key of AdminGate".into())
            });
        }
        let url = format!("{}/api/jwks.json", self.url);
        let fetched =
            tokio::task::spawn_blocking(move || fetch_keys(&url)).await.unwrap_or_else(|e| Err(e.to_string()));
        *asked = Some(Instant::now());
        let keys = fetched
            .map_err(|e| Refusal::Unreachable(format!("cannot read the key of AdminGate at {}: {e}", self.url)))?;
        let key = keys.get(kid).cloned();
        *self.keys.write().unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(keys));
        key.ok_or_else(invalid)
    }
}

fn unpack<T: DeserializeOwned>(part: &str) -> Option<T> {
    serde_json::from_slice(&B64.decode(part).ok()?).ok()
}

fn fetch_keys(url: &str) -> Result<Keys, String> {
    #[derive(Default, Deserialize)]
    #[serde(default)]
    struct Key {
        kty: String,
        crv: String,
        kid: String,
        x: String,
    }
    #[derive(Deserialize)]
    struct Set {
        keys: Vec<Key>,
    }
    #[allow(deprecated)] // for want of post-quantum algorithms, which public keys do not need
    let tls = ureq::tls::TlsConfig::builder()
        .unversioned_rustls_crypto_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .build();
    let agent: ureq::Agent =
        ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(5))).tls_config(tls).build().into();
    let mut answer = agent.get(url).call().map_err(|e| e.to_string())?;
    let body = answer.body_mut().with_config().limit(1 << 20).read_to_vec().map_err(|e| e.to_string())?;
    let set: Set = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
    let keys: Keys = set
        .keys
        .into_iter()
        .filter(|k| k.kty == "OKP" && k.crv == "Ed25519")
        .filter_map(|k| Some((k.kid, B64.decode(k.x).ok().filter(|x| x.len() == 32)?)))
        .collect();
    if keys.is_empty() { Err("no key in the answer".into()) } else { Ok(keys) }
}
