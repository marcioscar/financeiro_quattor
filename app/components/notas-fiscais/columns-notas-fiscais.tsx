"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { FileText } from "lucide-react";
import type { NotaFiscalSaida } from "~/models/notas-fiscais.server";

const formatadorMoeda = new Intl.NumberFormat("pt-BR", {
	style: "currency",
	currency: "BRL",
});

const formatadorData = new Intl.DateTimeFormat("pt-BR", {
	day: "2-digit",
	month: "2-digit",
	year: "numeric",
});

export function getColumnsNotasFiscais(): ColumnDef<NotaFiscalSaida>[] {
	return [
		{
			accessorKey: "numero",
			header: "Número",
			cell: ({ row }) => row.original.numero ?? "-",
		},
		{
			accessorKey: "tipo",
			header: "Tipo",
			cell: ({ row }) => row.original.tipo ?? "-",
		},
		{
			accessorKey: "nomeCliente",
			header: "Cliente",
			cell: ({ row }) => row.original.nomeCliente ?? "-",
		},
		{
			accessorKey: "dataEmissao",
			header: "Emissão",
			cell: ({ row }) => {
				const data = row.original.dataEmissao;
				return data ? formatadorData.format(new Date(data)) : "-";
			},
		},
		{
			accessorKey: "status",
			header: "Status",
			cell: ({ row }) => row.original.status ?? "-",
		},
		{
			accessorKey: "origem",
			header: "Emitida por",
			cell: ({ row }) => (row.original.origem === "recepcao" ? "Recepção" : "EVO (histórico)"),
		},
		{
			accessorKey: "linkDownloadPDF",
			header: "PDF",
			cell: ({ row }) =>
				row.original.linkDownloadPDF ? (
					<a
						href={row.original.linkDownloadPDF}
						target="_blank"
						rel="noopener noreferrer"
						title="Abrir PDF"
						className="text-sky-600 hover:text-sky-700">
						<FileText className="size-4" />
					</a>
				) : (
					"-"
				),
		},
		{
			accessorKey: "valorTotal",
			header: "Valor",
			cell: ({ row }) => formatadorMoeda.format(row.original.valorTotal),
		},
	];
}
