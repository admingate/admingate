use std::sync::{
    Mutex,
    atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst},
};

use axum::{
    body::{Body, to_bytes},
    routing::{any, post},
};
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde_json::Value;
use tower::ServiceExt;

use super::*;

/// A fake AdminGate: it publishes a key and signs with it.
#[derive(Clone)]
struct Hub(Arc<HubState>);
struct HubState {
    key: Mutex<(String, u8)>, // its id, and the seed
    hits: AtomicUsize,
    down: AtomicBool,
}

fn pair(seed: u8) -> Ed25519KeyPair {
    Ed25519KeyPair::from_seed_unchecked(&[seed; 32]).unwrap()
}

impl Hub {
    async fn start(seed: u8) -> (Self, String) {
        let hub = Self(Arc::new(HubState {
            key: Mutex::new(("k1".into(), seed)),
            hits: AtomicUsize::new(0),
            down: AtomicBool::new(false),
        }));
        let h = hub.clone();
        let jwks = async move || {
            h.0.hits.fetch_add(1, SeqCst);
            if h.0.down.load(SeqCst) {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
            let (kid, seed) = h.0.key.lock().unwrap().clone();
            Json(json!({ "keys": [{ "kty": "OKP", "crv": "Ed25519", "kid": kid, "x": B64.encode(pair(seed).public_key()) }] })).into_response()
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, Router::new().route("/api/jwks.json", get(jwks))).await });
        (hub, url)
    }

    fn sign(&self, over: Value) -> String {
        let (kid, seed) = self.0.key.lock().unwrap().clone();
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
        let mut claims = json!({ "iss": "admingate", "aud": "orders", "sub": "7", "username": "ann", "name": "Ann", "admin": false, "perms": ["order:view"], "exp": now + 60 });
        let mut alg = json!("EdDSA");
        for (k, v) in over.as_object().unwrap() {
            if k == "alg" { alg = v.clone() } else { claims[k] = v.clone() }
        }
        let signed =
            format!("{}.{}", B64.encode(json!({ "alg": alg, "kid": kid }).to_string()), B64.encode(claims.to_string()));
        format!("{signed}.{}", B64.encode(pair(seed).sign(signed.as_bytes())))
    }

    fn ann(&self) -> String {
        self.sign(json!({}))
    }
}

async fn hello(user: Option<User>) -> String {
    user.map_or("hello".into(), |u| format!("hello {} {}", u.id, u.username))
}

fn declared(url: &str, dev: &str) -> Gate {
    Gate::with("orders", url, dev).perm("order:view", "View orders").perm("order:edit", "Edit orders")
}

fn app(url: &str, dev: &str) -> Router {
    declared(url, dev)
        .route("/orders", "order:view", get(hello))
        .route("/orders", "order:edit", post(hello))
        .route("/every", "order:edit", any(hello))
        .route("/any", SIGNED_IN, get(hello))
        .route("/ping", PUBLIC, get(hello))
        .route("/wrong", PUBLIC, get(async |u: User| u.name))
        .into_router()
}

async fn call(app: &Router, method: &str, path: &str, headers: &[(&str, &str)]) -> (u16, String) {
    let mut request = Request::builder().method(method).uri(path);
    let mut from = Some("127.0.0.1:5000");
    for (k, v) in headers {
        match *k {
            "from" => from = Some(*v).filter(|v| !v.is_empty()),
            _ => request = request.header(*k, *v),
        }
    }
    let mut request = request.body(Body::empty()).unwrap();
    if let Some(from) = from {
        request.extensions_mut().insert(ConnectInfo(from.parse::<SocketAddr>().unwrap()));
    }
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status().as_u16();
    (status, String::from_utf8(to_bytes(response.into_body(), 1 << 20).await.unwrap().to_vec()).unwrap())
}

#[track_caller]
fn want(status: u16, part: &str, got: (u16, String)) {
    assert!(got.0 == status && got.1.contains(part), "want {status} {part:?}, got {got:?}");
}

#[tokio::test]
async fn routes() {
    let (hub, url) = Hub::start(1).await;
    let app = app(&url, "");
    let ann = hub.ann();
    let ann = &[(HEADER, ann.as_str())][..];
    want(200, "hello 7 ann", call(&app, "GET", "/orders", ann).await);
    want(403, "order:edit", call(&app, "POST", "/orders", ann).await);
    let boss = hub.sign(json!({ "admin": true, "perms": null }));
    want(200, "hello", call(&app, "POST", "/orders", &[(HEADER, &boss)]).await);
    want(405, "", call(&app, "DELETE", "/orders", &[(HEADER, &boss)]).await);
    // any() is a fallback inside axum: it must be guarded all the same.
    want(403, "order:edit", call(&app, "PUT", "/every", ann).await);
    want(401, "unauthenticated", call(&app, "GET", "/every", &[]).await);
    want(200, "hello", call(&app, "PUT", "/every", &[(HEADER, &boss)]).await);
    let none = hub.sign(json!({ "perms": null }));
    want(200, "hello", call(&app, "GET", "/any", &[(HEADER, &none)]).await);
    want(200, "hello", call(&app, "GET", "/ping", &[]).await);
    want(500, "Option<User>", call(&app, "GET", "/wrong", &[]).await);
    want(404, "", call(&app, "GET", "/nothing", ann).await);
    want(
        200,
        r#"{"id":"7","username":"ann","name":"Ann","admin":false,"perms":["order:view"]}"#,
        call(&app, "GET", "/_admingate/me", ann).await,
    );
    let manifest: Value = serde_json::from_str(&call(&app, "GET", "/_admingate/manifest", ann).await.1).unwrap();
    assert_eq!(
        manifest,
        json!({ "app": "orders", "perms": [{ "code": "order:view", "name": "View orders" }, { "code": "order:edit", "name": "Edit orders" }] })
    );
    for path in ["/orders", "/any", "/_admingate/me", "/_admingate/manifest"] {
        want(401, "unauthenticated", call(&app, "GET", path, &[]).await);
    }
    assert_eq!(hub.0.hits.load(SeqCst), 1, "the key is asked for once");
}

#[tokio::test]
async fn forged() {
    let (hub, url) = Hub::start(1).await;
    let (evil, _) = Hub::start(2).await;
    let app = app(&url, "");
    let good = hub.ann();
    let good: Vec<_> = good.split('.').collect();
    let admin = hub.sign(json!({ "admin": true }));
    let swapped = format!("{}.{}.{}", good[0], admin.split('.').nth(1).unwrap(), good[2]);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
    for (name, token) in [
        ("garbage", "a.b.c".into()),
        ("empty", String::new()),
        ("two parts", format!("{}.{}", good[0], good[1])),
        ("four parts", format!("{}.x", good.join("."))),
        ("other key", evil.ann()),
        ("swapped body", swapped),
        ("no signature", format!("{}.{}.", good[0], good[1])),
        ("alg none", hub.sign(json!({ "alg": "none" }))),
        ("alg HS256", hub.sign(json!({ "alg": "HS256" }))),
        ("issuer", hub.sign(json!({ "iss": "x" }))),
        ("nobody", hub.sign(json!({ "sub": "" }))),
        ("expired", hub.sign(json!({ "exp": now - 60 }))),
        ("no expiry", hub.sign(json!({ "exp": 0 }))),
    ] {
        let got = call(&app, "GET", "/orders", &[(HEADER, &token)]).await;
        assert_eq!(got.0, 401, "{name}: {got:?}");
    }
    let billing = hub.sign(json!({ "aud": "billing" }));
    want(401, "for the system", call(&app, "GET", "/orders", &[(HEADER, &billing)]).await);
    let late = hub.sign(json!({ "exp": now - 10 })); // clocks differ
    want(200, "hello", call(&app, "GET", "/orders", &[(HEADER, &late)]).await);
}

#[tokio::test]
async fn new_key_and_outage() {
    let (hub, url) = Hub::start(1).await;
    let gate = declared(&url, "");
    let auth = gate.auth.clone();
    let app = gate.route("/orders", "order:view", get(hello)).into_router();
    let ask = async || call(&app, "GET", "/orders", &[(HEADER, &hub.ann())]).await;
    hub.0.down.store(true, SeqCst);
    want(503, "admingate_unreachable", ask().await);
    hub.0.down.store(false, SeqCst);
    want(503, "", ask().await); // asked a moment ago
    *auth.asked.lock().await = None;
    want(200, "", ask().await);
    hub.0.down.store(true, SeqCst); // known keys go on working
    want(200, "", ask().await);
    let slow = auth.asked.lock().await; // so they do while another request waits for AdminGate
    want(200, "", ask().await);
    drop(slow);
    hub.0.down.store(false, SeqCst);
    *hub.0.key.lock().unwrap() = ("k2".into(), 3);
    want(401, "", ask().await); // asked a moment ago
    *auth.asked.lock().await = None;
    want(200, "", ask().await);
}

#[tokio::test]
async fn a_router_of_your_own() {
    let (hub, url) = Hub::start(1).await;
    let gate = declared(&url, "");
    let edit = Router::new().route("/edit", get(hello)).route("/every", any(hello)).layer(gate.require("order:edit"));
    let own = Router::new()
        .route("/view", get(hello).layer(gate.require("order:view")))
        .route("/open", get(async |u: User| format!("{}{}", u.can("order:view"), u.can("order:edit"))))
        .merge(edit)
        .fallback(async || "fallback");
    let app = gate.wrap(own).route("/health", get(async || "ok"));
    let ann = hub.ann();
    let ann = &[(HEADER, ann.as_str())][..];
    want(200, "hello", call(&app, "GET", "/view", ann).await);
    want(200, "truefalse", call(&app, "GET", "/open", ann).await);
    want(200, "fallback", call(&app, "GET", "/else", ann).await);
    want(200, "order:edit", call(&app, "GET", "/_admingate/manifest", ann).await);
    for path in ["/edit", "/every"] {
        want(403, "order:edit", call(&app, "GET", path, ann).await);
    }
    for path in ["/view", "/open", "/edit", "/every", "/else", "/_admingate/me"] {
        want(401, "unauthenticated", call(&app, "GET", path, &[]).await);
    }
    want(200, "ok", call(&app, "GET", "/health", &[]).await);
}

#[tokio::test]
async fn dev() {
    let all = app("", "all");
    want(200, "hello 0 dev", call(&all, "POST", "/orders", &[]).await);
    want(200, "hello", call(&all, "GET", "/orders", &[("from", "[::ffff:127.0.0.1]:80")]).await);
    want(401, "this machine", call(&all, "GET", "/orders", &[("from", "10.0.0.5:80")]).await);
    want(401, "connect_info", call(&all, "GET", "/orders", &[("from", "")]).await);
    want(401, "forwarded", call(&all, "GET", "/orders", &[("X-Forwarded-For", "1.2.3.4")]).await);
    want(401, "forwarded", call(&all, "GET", "/orders", &[(HEADER, "x")]).await);
    let some = app("", "order:view, other");
    want(200, "hello", call(&some, "GET", "/orders", &[]).await);
    want(403, "", call(&some, "POST", "/orders", &[]).await);
}

#[test]
fn mistakes() {
    let panics = |name: &str, f: fn()| assert!(std::panic::catch_unwind(f).is_err(), "{name} accepted");
    panics("bad code", || drop(declared("", "all").perm("order view", "x")));
    panics("declared twice", || drop(declared("", "all").perm("order:view", "x")));
    panics("no environment", || drop(declared("", "")));
    panics("both", || drop(declared("http://x", "all")));
    panics("undeclared permission", || drop(declared("", "all").route("/x", "order:veiw", get(hello))));
    panics("undeclared in require", || drop(declared("", "all").require("order:veiw")));
    panics("no permission", || drop(declared("", "all").route("/x", "", get(hello))));
}
