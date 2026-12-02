import { describe, expect, it } from 'vitest';
import { AdditionalKind } from '@prisma/client';
import {
  assertCustomProductBase,
  assertDiscountWithinSubtotal,
  computeTotals,
  isValidCpf,
  itemDisplayName,
  normalizeCpf,
  normalizeForMatch,
  type OrderWithRelations,
} from './order.helpers';

function makeOrder(overrides: Partial<OrderWithRelations> = {}): OrderWithRelations {
  const base = {
    discount: 0 as never,
    serviceRate: 10 as never,
    deliveryFee: 0 as never,
    payments: [] as never,
    items: [
      {
        quantity: 2,
        unitPrice: 10 as never,
        status: 'DONE',
        additionals: [{ price: 2.5 as never }],
      },
      {
        quantity: 1,
        unitPrice: 15 as never,
        status: 'WAITING',
        additionals: [] as never,
      },
    ],
  } as unknown as OrderWithRelations;
  return { ...base, ...overrides };
}

describe('computeTotals', () => {
  it('sums items + additionals and applies 10% service fee', () => {
    const t = computeTotals(makeOrder());
    // (10 + 2.5) * 2 = 25 ; + 15 = 40 subtotal
    expect(t.subtotal).toBe(40);
    expect(t.serviceFee).toBe(4); // 10% of 40
    expect(t.total).toBe(44);
    expect(t.remaining).toBe(44);
  });

  it('ignores cancelled items', () => {
    const order = makeOrder();
    order.items[1] = { ...order.items[1], status: 'CANCELLED' } as never;
    const t = computeTotals(order);
    expect(t.subtotal).toBe(25);
  });

  it('applies discount before the service fee', () => {
    const order = makeOrder({ discount: 10 as never });
    const t = computeTotals(order);
    expect(t.subtotal).toBe(40);
    expect(t.discount).toBe(10);
    expect(t.serviceFee).toBe(3); // 10% of (40 - 10)
    expect(t.total).toBe(33);
  });

  it('computes remaining after partial payment', () => {
    const order = makeOrder({ payments: [{ amount: 20 as never }] as never });
    const t = computeTotals(order);
    expect(t.paid).toBe(20);
    expect(t.remaining).toBe(24);
  });

  it('adds the delivery fee (online order) to the total, after the service fee', () => {
    const order = makeOrder({ deliveryFee: 5 as never });
    const t = computeTotals(order);
    // 40 subtotal + 4 service fee + 5 delivery fee
    expect(t.deliveryFee).toBe(5);
    expect(t.total).toBe(49);
  });
});

describe('assertCustomProductBase', () => {
  const BASE = { kind: AdditionalKind.BASE };
  const ADDON = { kind: AdditionalKind.ADDON };
  const custom = { isCustom: true, name: 'Monte o Seu Pastel' };
  const regular = { isCustom: false, name: 'Pastel de Frango' };

  it('accepts a custom product with exactly one base (plus any addons)', () => {
    expect(() => assertCustomProductBase(custom, [BASE])).not.toThrow();
    expect(() => assertCustomProductBase(custom, [BASE, ADDON, ADDON])).not.toThrow();
  });

  it('rejects a custom product without a base — would be a R$0 item', () => {
    expect(() => assertCustomProductBase(custom, [])).toThrow(/sabor-base/);
    expect(() => assertCustomProductBase(custom, [ADDON])).toThrow(/sabor-base/);
  });

  it('rejects a custom product with two bases — would charge two dishes in one', () => {
    expect(() => assertCustomProductBase(custom, [BASE, BASE])).toThrow(/sabor-base/);
  });

  it('accepts a regular product with addons only, rejects it with a base attached', () => {
    expect(() => assertCustomProductBase(regular, [ADDON, ADDON])).not.toThrow();
    expect(() => assertCustomProductBase(regular, [])).not.toThrow();
    expect(() => assertCustomProductBase(regular, [BASE])).toThrow(/não aceita/);
  });
});

describe('isValidCpf / normalizeCpf — identidade do cliente no site público (achado do cliente/dono)', () => {
  it('aceita um CPF válido (dígitos verificadores corretos), formatado ou não', () => {
    expect(isValidCpf(normalizeCpf('100.000.148-26'))).toBe(true);
    expect(isValidCpf('10000014826')).toBe(true);
  });

  it('rejeita um CPF com dígito verificador errado (erro de digitação)', () => {
    expect(isValidCpf('10000014827')).toBe(false);
  });

  it('rejeita CPF com quantidade errada de dígitos', () => {
    expect(isValidCpf('123')).toBe(false);
    expect(isValidCpf('123456789012')).toBe(false);
  });

  it('rejeita os "CPFs" de 11 dígitos repetidos, que passariam no cálculo do dígito verificador', () => {
    expect(isValidCpf('11111111111')).toBe(false);
    expect(isValidCpf('00000000000')).toBe(false);
  });
});

describe('normalizeForMatch — reconhecimento de endereço tolerante a acento/caixa/espaçamento (achado do cliente/dono)', () => {
  it('reconhece o mesmo endereço digitado com acento/maiúscula/espaço duplo diferentes', () => {
    expect(normalizeForMatch('Rua Ana Esperança')).toBe(normalizeForMatch('rua  ana esperanca'));
  });

  it('ainda distingue ruas realmente diferentes', () => {
    expect(normalizeForMatch('Rua das Flores')).not.toBe(normalizeForMatch('Rua das Palmeiras'));
  });
});

describe('itemDisplayName', () => {
  it('returns the plain product name when there is no combo', () => {
    expect(itemDisplayName('Morango (Água)', null)).toBe('Morango (Água)');
    expect(itemDisplayName('Morango (Água)', undefined)).toBe('Morango (Água)');
  });

  it('combines the fruits with the base extracted from the product name', () => {
    expect(itemDisplayName('Morango (Água)', 'Abacaxi + Morango')).toBe('Abacaxi + Morango (Água)');
  });

  it('falls back to just the combo label when the product name has no base suffix', () => {
    expect(itemDisplayName('Suco Especial', 'Abacaxi + Morango')).toBe('Abacaxi + Morango');
  });
});

describe('assertDiscountWithinSubtotal', () => {
  it('aceita desconto menor que o subtotal', () => {
    expect(() => assertDiscountWithinSubtotal(10, 40)).not.toThrow();
  });

  it('aceita desconto igual ao subtotal (cortesia do pedido inteiro)', () => {
    expect(() => assertDiscountWithinSubtotal(40, 40)).not.toThrow();
  });

  it('aceita a folga de arredondamento', () => {
    expect(() => assertDiscountWithinSubtotal(40.0005, 40)).not.toThrow();
  });

  it('recusa desconto maior que o subtotal, com o valor na mensagem', () => {
    expect(() => assertDiscountWithinSubtotal(50, 40)).toThrowError(/R\$ 40,?\.?00/);
  });

  it('recusa qualquer desconto quando o pedido não tem itens ativos', () => {
    expect(() => assertDiscountWithinSubtotal(5, 0)).toThrow();
  });

  it('antes da correção, um desconto acima do subtotal zerava o total do pedido', () => {
    // Era isso que o limite evita: subtotal 40, desconto 50 -> total negativo e
    // `remaining` travado em zero, ou seja, pedido fechado como pago sem receber nada.
    const t = computeTotals(makeOrder({ discount: 50 as never }));
    expect(t.total).toBeLessThan(0);
    expect(t.remaining).toBe(0);
  });
});
