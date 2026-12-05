"""Cria os pedidos "em andamento" da noite (demonstração) logo antes da captura."""

import json
import random
import subprocess
import urllib.request

API = "http://localhost:4000/api"
SLUG = "rei-do-suco"
random.seed(7)


FIN = {}


def call(method, path, body=None, token=None, ip=None):
    req = urllib.request.Request(API + path, method=method)
    req.add_header("content-type", "application/json")
    if token:
        req.add_header("authorization", "Bearer " + token)
    # IP variado por chamada: o limitador de requisições é por IP e aqui é tudo local.
    req.add_header("x-forwarded-for", ip or f"10.9.{random.randint(0, 250)}.{random.randint(1, 250)}")
    if FIN.get("token"):
        req.add_header("x-finance-token", FIN["token"])
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(req, data) as r:
            txt = r.read().decode()
            return json.loads(txt) if txt else None
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{method} {path}: {e.code} {e.read().decode()[:300]}")


def login():
    return call("POST", "/auth/login", {"email": "admin@gestrest.com", "password": "123456"})["accessToken"]


def sql(q):
    subprocess.run(["psql", "-h", "/tmp/pg", "-U", "gestrest", "gestrest", "-q", "-c", q], check=True)


T = login()
products = call("GET", f"/public/{SLUG}/catalog/products")
zones = call("GET", f"/public/{SLUG}/delivery-zones")
zones = [z for z in zones if z.get("active", True)]


def pick(names):
    out = []
    for n in names:
        m = [p for p in products if p["name"].lower().startswith(n.lower()) and not p["isCustom"] and p["available"]]
        if m:
            out.append(m[0])
    return out


MENU = pick([
    "Pastel de Carne", "Carne", "Frango", "Calabresa", "Picanha", "Carne Seca", "Costela", "Camarão",
    "Batata Frita", "Dadinho", "Laranja", "Morango", "Maracujá", "Abacaxi", "Coca", "Guaraná", "Açaí",
    "Mini Pizza", "Chocolate",
])
MENU = list({p["id"]: p for p in MENU}.values())
print("produtos para pedidos:", [p["name"] for p in MENU])

NOMES = ["Mariana Souza", "Rafael Lima", "Beatriz Alves", "Lucas Pereira", "Camila Rocha", "Diego Martins",
         "Juliana Costa", "Pedro Henrique", "Larissa Melo", "Thiago Ramos", "Fernanda Dias", "Gustavo Nunes",
         "Patrícia Gomes", "Bruno Carvalho", "Aline Ferreira", "Rodrigo Barros", "Vanessa Teixeira",
         "Felipe Moreira", "Carla Ribeiro", "André Santos"]
RUAS = ["Rua das Palmeiras", "Av. Brasil", "Rua São Paulo", "Rua Sete de Setembro", "Rua XV de Novembro",
        "Rua Tiradentes", "Av. Independência", "Rua Duque de Caxias"]

ip_n = [10]


def novo_pedido():
    ip_n[0] += 1
    tipo = random.choice(["DELIVERY", "DELIVERY", "PICKUP"])
    itens = random.sample(MENU, random.randint(1, 3))
    body = {
        "orderType": tipo,
        "customerName": random.choice(NOMES),
        "customerPhone": "199" + str(random.randint(10000000, 99999999)),
        "declaredPaymentMethod": random.choice(["CASH", "CREDIT", "DEBIT", "CREDIT"]),
        "items": [{"productId": p["id"], "quantity": random.choice([1, 1, 1, 2])} for p in itens],
    }
    if tipo == "DELIVERY":
        body.update({"deliveryZoneId": random.choice(zones)["id"], "deliveryStreet": random.choice(RUAS),
                     "deliveryNumber": str(random.randint(10, 990))})
    if body["declaredPaymentMethod"] == "CASH":
        body["changeFor"] = 100
    return call("POST", f"/public/{SLUG}/orders", body, ip=f"10.0.{ip_n[0] // 200}.{ip_n[0] % 200 + 1}")


def ciclo(order, ate):
    """Leva o pedido pelas etapas reais: aceitar -> produzir -> pronto -> entregar/pagar."""
    oid = order["id"]
    full = call("GET", f"/orders/{oid}", token=T)
    if full["status"] in ("PENDING", "AWAITING_ACCEPTANCE", "PENDING_ACCEPTANCE") or ate != "novo":
        try:
            call("POST", f"/orders/{oid}/accept", token=T)
        except RuntimeError:
            pass
    if ate in ("novo", "aceito"):
        return
    full = call("GET", f"/orders/{oid}", token=T)
    for it in full["items"]:
        call("POST", f"/orders/items/{it['id']}/status", {"status": "PREPARING"}, token=T)
        if ate != "preparando":
            call("POST", f"/orders/items/{it['id']}/status", {"status": "DONE"}, token=T)
    if ate in ("preparando", "pronto"):
        return
    call("POST", f"/orders/{oid}/deliver", token=T)


# ---------- noite em andamento (rodar logo antes de capturar) ----------
call("PATCH", "/catalog/auto-complete", {"marginMinutes": None}, token=T)  # não fechar sozinho durante a gravação
vivos = []
for etapa in ["preparando"] * 4 + ["pronto"] * 2:
    o = novo_pedido()
    ciclo(o, etapa)
    vivos.append(o["id"])
for i, oid in enumerate(vivos):
    minuto = 20 * 60 + 14 + i * 4
    ts = f"date '2026-12-05' + time '{minuto // 60:02d}:{minuto % 60:02d}' + interval '3 hours'"
    sql(f"update orders set \"createdAt\"={ts}, \"openedAt\"={ts}, \"acceptedAt\"={ts} + interval '1 min', \"estimatedReadyAt\"={ts} + interval '30 min' where id='{oid}';"
        f"update orders set \"readyAt\"={ts} + interval '14 min' where id='{oid}' and \"readyAt\" is not null;"
        f"update order_items set \"createdAt\"={ts} where \"orderId\"='{oid}';")
print("pedidos em andamento:", len(vivos))
