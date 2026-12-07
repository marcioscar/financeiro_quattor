import { useMemo, useState } from "react";
import { useLoaderData } from "react-router";
import type { Route } from "./+types/receitas";
import {
	getReceitas,
	createReceita,
	updateReceita,
	deleteReceita,
} from "~/models/receitas.server";
import { DataTable } from "~/components/desp-table";
import { getColumnsRec } from "~/components/receitas/columns-rec";
import { DialogNovaReceita } from "~/components/receitas/dialog-nova-receita";
import { DialogEditarReceita } from "~/components/receitas/dialog-editar-receita";
import type { Receita } from "~/components/receitas/columns-rec";
import { CabecalhoPagina, FaixaIndicadores, MiniKpi, Pagina } from "~/components/pagina";

export async function loader() {
	const receitas = await getReceitas();
	return { receitas };
}

export async function action({ request }: Route.ActionArgs) {
	if (request.method !== "POST") return null;

	const formData = await request.formData();
	const intent = formData.get("intent");

	if (intent === "excluir_receita") {
		const id = formData.get("id");
		if (typeof id === "string" && id) {
			try {
				await deleteReceita(id);
				return { success: true };
			} catch {
				return { error: "Erro ao excluir receita" };
			}
		}
		return { error: "ID inválido" };
	}

	if (intent === "editar_receita") {
		const id = formData.get("id");
		const forma = formData.get("forma");
		const descricao = formData.get("descricao");
		const valorStr = formData.get("valor");
		const dataStr = formData.get("data");
		const status = formData.get("status");

		if (
			typeof id !== "string" ||
			!id ||
			typeof forma !== "string" ||
			!forma.trim() ||
			typeof descricao !== "string" ||
			!descricao.trim() ||
			typeof valorStr !== "string" ||
			!valorStr ||
			typeof dataStr !== "string" ||
			!dataStr ||
			typeof status !== "string" ||
			!status.trim()
		) {
			return { error: "Preencha todos os campos" };
		}

		const valor = parseFloat(valorStr.replace(",", "."));
		if (isNaN(valor) || valor < 0) {
			return { error: "Valor inválido" };
		}

		const data = new Date(dataStr);
		if (isNaN(data.getTime())) {
			return { error: "Data inválida" };
		}

		try {
			await updateReceita(id, {
				forma: forma.trim(),
				descricao: descricao.trim(),
				valor,
				data,
				status: status.trim(),
			});
			return { success: true };
		} catch {
			return { error: "Erro ao atualizar receita" };
		}
	}

	if (intent === "criar_receita") {
		const forma = formData.get("forma");
		const descricao = formData.get("descricao");
		const valorStr = formData.get("valor");
		const dataStr = formData.get("data");
		const status = formData.get("status");

		if (
			typeof forma !== "string" ||
			!forma.trim() ||
			typeof descricao !== "string" ||
			!descricao.trim() ||
			typeof valorStr !== "string" ||
			!valorStr ||
			typeof dataStr !== "string" ||
			!dataStr ||
			typeof status !== "string" ||
			!status.trim()
		) {
			return { error: "Preencha todos os campos" };
		}

		const valor = parseFloat(valorStr.replace(",", "."));
		if (isNaN(valor) || valor < 0) {
			return { error: "Valor inválido" };
		}

		const data = new Date(dataStr);
		if (isNaN(data.getTime())) {
			return { error: "Data inválida" };
		}

		try {
			await createReceita({
				forma: forma.trim(),
				descricao: descricao.trim(),
				valor,
				data,
				status: status.trim(),
			});
			return { success: true };
		} catch {
			return { error: "Erro ao cadastrar receita" };
		}
	}

	return null;
}

function formatarMoeda(valor: number | null | undefined): string {
	if (valor == null) return "-";
	return new Intl.NumberFormat("pt-BR", {
		style: "currency",
		currency: "BRL",
	}).format(valor);
}

export default function Receitas() {
	const { receitas } = useLoaderData<typeof loader>();
	const [editingReceita, setEditingReceita] = useState<Receita | null>(null);
	const resumo = useMemo(() => {
		const hoje = new Date();
		const mesAtual = hoje.getMonth();
		const anoAtual = hoje.getFullYear();
		let mes = 0;
		let qtdMes = 0;
		let stone = 0;
		let ano = 0;
		for (const r of receitas as Receita[]) {
			if (!r.data) continue;
			const data = new Date(r.data);
			if (data.getUTCFullYear() !== anoAtual) continue;
			ano += r.valor ?? 0;
			if (data.getUTCMonth() !== mesAtual) continue;
			mes += r.valor ?? 0;
			qtdMes++;
			if (r.origem_stone) stone += r.valor ?? 0;
		}
		return { mes, qtdMes, stone, ano };
	}, [receitas]);

	return (
		<Pagina>
			<CabecalhoPagina titulo="Receitas" descricao="Entradas do ano; as de cartão vêm da Conciliação.">
				<DialogNovaReceita />
			</CabecalhoPagina>
			<FaixaIndicadores>
				<MiniKpi titulo="Total do mês" valor={formatarMoeda(resumo.mes)} nota={`${resumo.qtdMes} lançamentos`} />
				<MiniKpi titulo="Cartões (Stone) no mês" valor={formatarMoeda(resumo.stone)} nota="confirmados na Conciliação" />
				<MiniKpi titulo="Outras no mês" valor={formatarMoeda(resumo.mes - resumo.stone)} nota="pix, transferências, rendimentos" />
				<MiniKpi titulo="Total do ano" valor={formatarMoeda(resumo.ano)} nota={String(new Date().getFullYear())} />
			</FaixaIndicadores>

			<DataTable
				columns={getColumnsRec({ onEdit: setEditingReceita })}
				data={receitas}
				getRowId={(row) => row.id}
				onRowClick={setEditingReceita}
				filterColumn="forma"
				filterPlaceholder="Filtrar por forma..."
			/>
			{editingReceita && (
				<DialogEditarReceita
					receita={editingReceita}
					open={!!editingReceita}
					onClose={() => setEditingReceita(null)}
				/>
			)}
		</Pagina>
	);
}
