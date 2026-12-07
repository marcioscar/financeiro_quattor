"use client";

import { ArrowUpDown, Pencil } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";

export type Receita = {
	id: string;
	forma?: string | null;
	descricao?: string | null;
	valor?: number | null;
	data?: Date | null;
	status?: string | null;
	origem_stone?: string | null;
	origem_extrato_hash?: string | null;
};

/** De onde veio a receita, quando não foi digitada (igual ao brassacoAdm). */
const CORES_ORIGEM = {
	stone: "border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
	extrato: "border-sky-200 bg-sky-100 text-sky-800 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300",
} as const;

function origemDaReceita(r: Receita): { rotulo: string; titulo: string; cor: string } | null {
	if (r.origem_stone)
		return { rotulo: "Stone", titulo: "Confirmada na Conciliação (depósitos da Stone)", cor: CORES_ORIGEM.stone };
	if (r.origem_extrato_hash)
		return { rotulo: "Extrato", titulo: "Importada do extrato do Itaú", cor: CORES_ORIGEM.extrato };
	return null;
}

export type ReceitaTableOptions = {
	onEdit?: (receita: Receita) => void;
};

export function getColumnsRec(options?: ReceitaTableOptions): ColumnDef<Receita>[] {
	const columns: ColumnDef<Receita>[] = [];
	const onEdit = options?.onEdit;

	if (onEdit) {
		columns.push({
			id: "actions",
			header: "",
			cell: ({ row }) => (
				<Button
					variant="ghost"
					size="icon"
					className="size-8"
					onClick={(e) => {
						e.stopPropagation();
						onEdit(row.original);
					}}
					aria-label="Editar"
				>
					<Pencil className="size-4" />
				</Button>
			),
			enableSorting: false,
		});
	}

	columns.push(
		{
			accessorKey: "forma",
			header: "Forma",
			cell: ({ row }) => row.getValue("forma") ?? "—",
		},
		{
			accessorKey: "valor",
			header: () => <div className="text-right">Valor</div>,
			cell: ({ row }) => {
				const valor = row.getValue("valor") as number | null;
				if (valor == null) return <div className="text-right">—</div>;
				return (
					<div className="text-right">
						{new Intl.NumberFormat("pt-BR", {
							style: "currency",
							currency: "BRL",
						}).format(valor)}
					</div>
				);
			},
		},
		{
			accessorKey: "descricao",
			header: ({ column }) => (
				<Button
					variant="ghost"
					onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
				>
					Descrição
					<ArrowUpDown className="ml-2 size-4" />
				</Button>
			),
			cell: ({ row }) => {
				const origem = origemDaReceita(row.original);
				return (
					<span className="inline-flex items-center gap-2">
						{row.original.descricao}
						{origem ? (
							<Badge variant="outline" className={origem.cor} title={origem.titulo}>
								{origem.rotulo}
							</Badge>
						) : null}
					</span>
				);
			},
		},
		{
			accessorKey: "status",
			header: "Status",
			cell: ({ row }) => row.getValue("status") ?? "—",
		},
		{
			accessorKey: "data",
			header: "Data",
			cell: ({ row }) => {
				const data = row.getValue("data") as Date | null;
				if (data == null) return "—";
				return new Intl.DateTimeFormat("pt-BR", {
					day: "2-digit",
					month: "2-digit",
					year: "numeric",
					timeZone: "UTC",
				}).format(new Date(data));
			},
		},
	);

	return columns;
}
