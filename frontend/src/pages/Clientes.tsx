import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';
import { brl, phone } from '../lib/format';
import { Card, EmptyState, Modal, PageHeader, Spinner } from '../components/ui';
import { orderStatusLabels, orderTypeLabels } from '../components/ui';
import type { OrderStatus, OrderType } from '../types';

/**
 * Clientes do restaurante. As rotas existiam sem tela nenhuma: o cadastro crescia a cada
 * pedido e não havia como consultá-lo — nem para atender um pedido de exclusão de dados.
 */

interface CustomerRow {
  id: string;
  name: string;
  phone: string | null;
  cpf: string | null;
  createdAt: string;
  orders: number;
  totalSpent: number;
  lastOrderAt: string | null;
}

interface HistoryOrder {
  id: string;
  number: number;
  orderType: OrderType;
  status: OrderStatus;
  createdAt: string;
  address: string | null;
  paid: number;
  methods: string[];
  items: string[];
}

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');

function History({ customerId, onClose }: { customerId: string; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ['customer-history', customerId],
    queryFn: async () =>
      (await api.get<{ customer: CustomerRow; orders: HistoryOrder[] }>(`/customers/${customerId}/history`))
        .data,
  });

  return (
    <Modal open onClose={onClose} title={data?.customer.name ?? 'Cliente'} wide>
      {isLoading || !data ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-gray-500">
            {data.customer.phone ? phone(data.customer.phone) : 'sem telefone'}
            {data.customer.cpf ? ` · CPF ${data.customer.cpf}` : ''} · cliente desde{' '}
            {date(data.customer.createdAt)}
          </p>
          {data.orders.length === 0 && <p className="text-sm">Nenhum pedido ainda.</p>}
          {data.orders.map((order) => (
            <div key={order.id} className="rounded-md border border-gray-200 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">
                  #{order.number} · {orderTypeLabels[order.orderType]}
                </span>
                <span>
                  {new Date(order.createdAt).toLocaleString('pt-BR')} ·{' '}
                  {order.paid > 0 ? brl(order.paid) : orderStatusLabels[order.status]}
                </span>
              </div>
              {order.address && (
                <div className="mt-1 text-gray-900">{order.address}</div>
              )}
              <div className="mt-1 text-gray-900">{order.items.join(' · ')}</div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

export default function Clientes() {
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const { data = [], isLoading } = useQuery({
    queryKey: ['customers', search],
    queryFn: async () =>
      (await api.get<CustomerRow[]>('/customers', { params: { search: search || undefined } })).data,
  });

  return (
    <div>
      <PageHeader title="Clientes" />

      <Card className="mb-4">
        <input
          className="input"
          placeholder="Buscar por nome, telefone ou CPF"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </Card>

      {isLoading ? (
        <Spinner />
      ) : data.length === 0 ? (
        <Card>
          <EmptyState title={search ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado ainda'}>
            {search
              ? 'Tente outro nome, telefone ou CPF.'
              : 'O cadastro cresce sozinho a cada pedido feito pelo site.'}
          </EmptyState>
        </Card>
      ) : (
        <Card className="!p-0">
          <div className="overflow-x-auto">
            <table className="table-pro min-w-[640px]">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Telefone</th>
                  <th className="text-right">Pedidos</th>
                  <th className="text-right">Total gasto</th>
                  <th>Último pedido</th>
                </tr>
              </thead>
              <tbody>
                {data.map((customer) => (
                  <tr
                    key={customer.id}
                    className="cursor-pointer hover:bg-gray-50"
                    onClick={() => setOpenId(customer.id)}
                  >
                    <td className="font-medium">{customer.name}</td>
                    <td className="text-gray-500">{phone(customer.phone)}</td>
                    <td className="text-right">{customer.orders}</td>
                    <td className="text-right font-medium">{brl(customer.totalSpent)}</td>
                    <td className="text-gray-500">{date(customer.lastOrderAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {openId && <History customerId={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}
