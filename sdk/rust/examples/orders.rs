//! A small backend for a system with the code "orders". Without AdminGate:
//!
//!     ADMINGATE_DEV=all cargo run --example orders          every permission
//!     ADMINGATE_DEV=order:view cargo run --example orders   only this one
//!     curl localhost:9000/orders

use std::{
    net::SocketAddr,
    sync::{Arc, Mutex},
};

use admingate::{Gate, User};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
};
use serde_json::{Value, json};

type Orders = Arc<Mutex<Vec<Value>>>; // those of a real system are in its database

async fn list(State(orders): State<Orders>) -> Json<Value> {
    Json(json!({ "items": *orders.lock().unwrap() }))
}

async fn approve(State(orders): State<Orders>, Path(id): Path<String>, user: User) -> Result<Json<Value>, StatusCode> {
    let mut orders = orders.lock().unwrap();
    let order = orders.iter_mut().find(|o| o["id"] == id && o["status"] == "refunding").ok_or(StatusCode::CONFLICT)?;
    order["status"] = "refunded".into();
    order["handled_by"] = user.name.into();
    Ok(Json(order.clone()))
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let orders: Orders = Arc::new(Mutex::new(vec![
        json!({ "id": "A1026", "item": "Keyboard", "status": "refunding" }),
        json!({ "id": "A1025", "item": "Mug", "status": "shipped" }),
    ]));
    let app = Gate::new("orders")
        .perm("order:view", "View orders")
        .perm("refund:approve", "Approve refunds")
        .route("/orders", "order:view", get(list))
        .route("/refunds/{id}/approve", "refund:approve", post(approve))
        .into_router()
        .with_state(orders);
    let host = if std::env::var_os("ADMINGATE_DEV").is_some() { "127.0.0.1" } else { "0.0.0.0" };
    let listener = tokio::net::TcpListener::bind((host, 9000)).await?;
    println!("orders on {}", listener.local_addr()?);
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await
}
