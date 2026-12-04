"use client";

import { Trash2 } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { calcularMensalidadeCentavos, formatarCentavos, repasseDaLinhaCentavos } from "./plano-preco-mensal";
import type { ClienteRepasseRow } from "./buscar-clientes-plano.server";

type ColumnOptions = {
  onUpdate: (id: string, patch: Partial<ClienteRepasseRow>) => void;
  onRemove: (id: string) => void;
};

function CelulaInput({
  value,
  onChange,
  className,
  placeholder,
}: {
  value: string;
  onChange: (valor: string) => void;
  className?: string;
  placeholder?: string;
}) {
  return (
    <Input
      value={value}
      placeholder={placeholder}
      className={className ?? "h-8 min-w-[120px]"}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function getColumnsRepasse(options: ColumnOptions): ColumnDef<ClienteRepasseRow>[] {
  const { onUpdate, onRemove } = options;

  return [
    {
      id: "acoes",
      header: "",
      cell: ({ row }) => (
        <Button
          variant="ghost"
          size="icon"
          className="size-8 text-destructive hover:text-destructive"
          aria-label="Remover linha"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(row.original.id);
          }}
        >
          <Trash2 className="size-4" />
        </Button>
      ),
      enableSorting: false,
    },
    {
      accessorKey: "nomeCliente",
      header: "Cliente",
      cell: ({ row }) => (
        <CelulaInput
          value={row.original.nomeCliente}
          placeholder="Nome do cliente"
          className="h-8 min-w-[160px]"
          onChange={(valor) => onUpdate(row.original.id, { nomeCliente: valor })}
        />
      ),
    },
    {
      accessorKey: "nomePlano",
      header: "Plano",
      cell: ({ row }) => (
        <CelulaInput
          value={row.original.nomePlano}
          placeholder="Nome do plano"
          className="h-8 min-w-[180px]"
          onChange={(valor) => onUpdate(row.original.id, { nomePlano: valor })}
        />
      ),
    },
    {
      accessorKey: "valorCentavos",
      header: "Total",
      cell: ({ row }) => (
        <Input
          type="number"
          min={0}
          step="0.01"
          value={row.original.valorCentavos ? (row.original.valorCentavos / 100).toFixed(2) : ""}
          className="h-8 min-w-[100px]"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            const reais = Number.parseFloat(e.target.value);
            onUpdate(row.original.id, {
              valorCentavos: Number.isFinite(reais) ? Math.round(reais * 100) : 0,
            });
          }}
        />
      ),
    },
    {
      id: "mensal",
      header: "Mensal",
      cell: ({ row }) => {
        const mensal = calcularMensalidadeCentavos(row.original.valorCentavos, row.original.nomePlano);
        return mensal == null ? "—" : formatarCentavos(mensal);
      },
    },
    {
      id: "repasse",
      header: "50%",
      cell: ({ row }) => {
        const repasse = repasseDaLinhaCentavos(row.original);
        if (repasse == null) return "—";
        const { diasTrancados, diasNoMes } = row.original;
        if (!diasTrancados || !diasNoMes) return formatarCentavos(repasse);
        return (
          <div className="leading-tight">
            <div>{formatarCentavos(repasse)}</div>
            <div className="text-xs text-amber-600 dark:text-amber-400">
              {diasTrancados} de {diasNoMes} dias trancado
            </div>
          </div>
        );
      },
    },
    {
      accessorKey: "nomeProfessor",
      header: "Professor",
      cell: ({ row }) => (
        <CelulaInput
          value={row.original.nomeProfessor ?? ""}
          placeholder="Professor(es)"
          className="h-8 min-w-[160px]"
          onChange={(valor) => onUpdate(row.original.id, { nomeProfessor: valor || null })}
        />
      ),
    },
  ];
}
