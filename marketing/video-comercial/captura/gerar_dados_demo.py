"""Gera dados de DEMONSTRAÇÃO num banco local para gravar as telas do vídeo.

Tudo passa pela API real do GestRest (pedido pelo site, aceite, produção, entrega,
pagamento, estoque, compras, despesas). Depois as datas são espalhadas pelos últimos
dias via SQL, para os gráficos de período terem o que mostrar.

Nunca rodar contra produção. Uso: python3 gerar_dados_demo.py
"""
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


# ---------- histórico: 12 dias ----------
historico = []
for dia in range(12, 0, -1):
    for _ in range(random.randint(5, 9)):
        o = novo_pedido()
        ciclo(o, "concluido")
        historico.append((o["id"], dia))
    T = login()
print("pedidos de histórico:", len(historico))

# espalha datas: dia D atrás, entre 18:10 e 22:50 (SP = UTC-3)
for oid, dia in historico:
    minuto = random.randint(18 * 60 + 10, 22 * 60 + 50)
    ts = f"(date '2026-12-05' - {dia}) + time '{minuto // 60:02d}:{minuto % 60:02d}' + interval '3 hours'"
    sql(f"update orders set \"createdAt\"={ts}, \"openedAt\"={ts}, \"acceptedAt\"={ts} + interval '1 min', \"readyAt\"={ts} + interval '22 min', \"estimatedReadyAt\"={ts} + interval '25 min', \"updatedAt\"={ts} + interval '35 min', \"closedAt\"={ts} + interval '35 min' where id='{oid}';"
        f"update payments set \"createdAt\"={ts} + interval '35 min' where \"orderId\"='{oid}';"
        f"update order_items set \"createdAt\"={ts} where \"orderId\"='{oid}';")

# ---------- hoje (noite de sábado, 20:40 no relógio da gravação) ----------
hoje = []
for etapa in ["concluido"] * 7 + ["pronto"] * 2 + ["preparando"] * 4:
    o = novo_pedido()
    ciclo(o, etapa)
    hoje.append(o["id"])
for i, oid in enumerate(hoje):
    minuto = 18 * 60 + 12 + i * 11
    ts = f"date '2026-12-05' + time '{minuto // 60:02d}:{minuto % 60:02d}' + interval '3 hours'"
    sql(f"update orders set \"createdAt\"={ts}, \"openedAt\"={ts}, \"acceptedAt\"={ts} + interval '1 min', \"estimatedReadyAt\"={ts} + interval '25 min', \"updatedAt\"={ts} + interval '20 min' where id='{oid}';"
        f"update orders set \"closedAt\"={ts} + interval '30 min' where id='{oid}' and \"closedAt\" is not null;"
        f"update orders set \"readyAt\"={ts} + interval '20 min' where id='{oid}' and \"readyAt\" is not null;"
        f"update payments set \"createdAt\"={ts} + interval '30 min' where \"orderId\"='{oid}';"
        f"update order_items set \"createdAt\"={ts} where \"orderId\"='{oid}';")
print("pedidos de hoje:", len(hoje))

# ---------- estoque, custos, compras ----------
T = login()
ings = call("GET", "/catalog/ingredients", token=T)
CAD = {  # nome: (unidade, mínimo, custo, saldo)
    "Laranja": ("kg", 20, 4.2, 34), "Morango": ("kg", 5, 18.9, 3.5), "Leite": ("L", 12, 5.6, 26),
    "Milho": ("kg", 4, 9.8, 7), "Mussarela": ("kg", 5, 42.5, 4.2), "Carne": ("kg", 6, 38.9, 11),
    "Frango": ("kg", 6, 21.5, 9.5), "Calabresa": ("kg", 4, 29.9, 6.4), "Açaí": ("L", 10, 19.0, 18),
    "Maracujá": ("kg", 4, 12.5, 2.8), "Abacaxi": ("un", 6, 7.5, 9), "Catupiry": ("kg", 2, 36.0, 3.1),
    "Presunto": ("kg", 3, 32.0, 4.5), "Chocolate": ("kg", 2, 45.0, 2.6),
}
ing_by = {}
for i in ings:
    for n in CAD:
        if i["name"].lower().startswith(n.lower()) and n not in ing_by:
            ing_by[n] = i
print("insumos cadastrados:", list(ing_by))
for n, i in ing_by.items():
    un, mn, custo, saldo = CAD[n]
    call("PATCH", f"/catalog/stock/{i['id']}", {"unit": un, "minQuantity": mn, "cost": custo}, token=T)
    call("POST", "/catalog/stock/movements", {"ingredientId": i["id"], "type": "PURCHASE",
                                              "quantity": saldo + 6, "unitCost": custo}, token=T)
    call("POST", "/catalog/stock/movements", {"ingredientId": i["id"], "type": "CONSUMPTION", "quantity": 6}, token=T)
# os demais insumos: inventário contado, com unidade e custo
for i in ings:
    if any(i is v for v in ing_by.values()):
        continue
    un = random.choice(["kg", "kg", "un", "L"])
    call("PATCH", f"/catalog/stock/{i['id']}", {"unit": un, "minQuantity": random.choice([1, 2, 3]),
                                                "cost": round(random.uniform(6, 40), 2)}, token=T)
    call("POST", "/catalog/stock/movements", {"ingredientId": i["id"], "type": "ADJUSTMENT",
                                              "quantity": random.choice([4, 5, 6, 8, 10, 12])}, token=T)

# ficha técnica simples dos produtos que mais saem
FICHAS = {"Laranja": [("Laranja", 0.45)], "Morango": [("Morango", 0.18), ("Leite", 0.25)],
          "Maracujá": [("Maracujá", 0.2)], "Carne": [("Carne", 0.12)], "Frango": [("Frango", 0.12), ("Catupiry", 0.03)],
          "Calabresa": [("Calabresa", 0.1), ("Mussarela", 0.04)], "Açaí": [("Açaí", 0.5)]}
for p in MENU:
    for chave, linhas in FICHAS.items():
        if chave.lower() in p["name"].lower():
            lines = [{"ingredientId": ing_by[n]["id"], "quantity": q} for n, q in linhas if n in ing_by]
            if lines:
                try:
                    call("PUT", f"/catalog/products/{p['id']}/recipe", {"lines": lines}, token=T)
                except RuntimeError as e:
                    print("ficha:", e)
            break

sup = call("POST", "/purchasing/suppliers", {"name": "Hortifruti Central", "phone": "(19) 3333-0000"}, token=T)
sup2 = call("POST", "/purchasing/suppliers", {"name": "Frios e Laticínios Bom Gosto"}, token=T)
if "Laranja" in ing_by and "Morango" in ing_by:
    pc = call("POST", "/purchasing/purchases", {"supplierId": sup["id"], "status": "ORDERED", "items": [
        {"ingredientId": ing_by["Laranja"]["id"], "quantity": 40, "unitCost": 4.2},
        {"ingredientId": ing_by["Morango"]["id"], "quantity": 8, "unitCost": 18.9}]}, token=T)
if "Mussarela" in ing_by:
    pc2 = call("POST", "/purchasing/purchases", {"supplierId": sup2["id"], "status": "ORDERED", "items": [
        {"ingredientId": ing_by["Mussarela"]["id"], "quantity": 6, "unitCost": 42.5},
        {"ingredientId": ing_by["Leite"]["id"], "quantity": 24, "unitCost": 5.6}]}, token=T)
    call("POST", f"/purchasing/purchases/{pc2['id']}/receive", {"createExpense": True, "paid": True}, token=T)

# senha do Financeiro (só deste banco local de demonstração)
try:
    call("PUT", "/finance-lock/password", {"newPassword": "demo1234", "loginPassword": "123456"}, token=T)
except RuntimeError as e:
    print("senha financeiro:", e)
FIN["token"] = call("POST", "/finance-lock/unlock", {"password": "demo1234"}, token=T)["token"]
for cat, desc, val, venc, pago in [
    ("UTILITIES", "Energia elétrica", 612.40, "2026-12-01", "2026-11-30"),
    ("RENT", "Aluguel de dezembro", 2800, "2026-12-10", None),
    ("PAYROLL", "Diárias do fim de semana", 480, "2026-12-07", None),
    ("FEES", "Taxas da maquininha", 212.75, "2026-11-30", "2026-11-30"),
    ("INGREDIENTS", "Hortifruti da semana", 386.20, "2026-12-02", "2026-12-02"),
    ("MAINTENANCE", "Gás", 145.00, "2026-12-03", "2026-12-03"),
]:
    b = {"category": cat, "description": desc, "amount": val, "dueDate": venc}
    if pago:
        b["paidAt"] = pago
    call("POST", "/purchasing/expenses", b, token=T)
print("ok")
