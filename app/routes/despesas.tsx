import { useMemo, useState } from "react";
import { useLoaderData } from "react-router";
import type { Route } from "./+types/despesas";
import {
	getDespesas,
	createDespesa,
	updateDespesa,
	deleteDespesa,
} from "~/models/despesas.server";
import { sincronizarDespesasSalarios } from "~/models/folha-despesas.server";
import { uploadReciboAndGetUrl } from "~/models/pocketbase.server";
import { jsonFieldUploadError, jsonFormError } from "~/lib/upload-errors";
import { despesaCaiNoMesCivil } from "~/lib/despesas-calendar";
import { DataTable } from "~/components/desp-table";
import { getColumns } from "~/components/columns-desp";
import { DialogNovaDespesa } from "~/components/despesas/dialog-nova-despesa";
import { DialogEditarDespesa } from "~/components/despesas/dialog-editar-despesa";
import type { Despesa } from "~/components/columns-desp";
import { CabecalhoPagina, FaixaIndicadores, MiniKpi, Pagina } from "~/components/pagina";

export async function loader() {
	// Garante que o lançamento de salários do mês reflita a folha paga.
	await sincronizarDespesasSalarios();
	const despesas = await getDespesas();
	return { despesas };
}

export async function action({ request }: Route.ActionArgs) {
	if (request.method !== "POST") return null;

	const formData = await request.formData();
	const intent = formData.get("intent");

		if (intent === "excluir") {
			const id = formData.get("id");
			if (typeof id === "string" && id) {
				try {
					await deleteDespesa(id);
					return { success: true };
				} catch {
					return { error: "Erro ao excluir despesa" };
				}
			}
			return { error: "ID inválido" };
		}

		if (intent === "editar") {
			const id = formData.get("id");
			const conta = formData.get("conta");
			const descricao = formData.get("descricao");
			const valorStr = formData.get("valor");
			const dataStr = formData.get("data");
			const tipo = formData.get("tipo");

			if (
				typeof id !== "string" ||
				!id ||
				typeof conta !== "string" ||
				!conta.trim() ||
				typeof descricao !== "string" ||
				!descricao.trim() ||
				typeof valorStr !== "string" ||
				!valorStr ||
				typeof dataStr !== "string" ||
				!dataStr ||
				typeof tipo !== "string" ||
				!tipo.trim()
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

			let reciboPath: string | undefined;
			const file = formData.get("comprovante");
			if (file instanceof File && file.size > 0) {
				try {
					const buffer = Buffer.from(await file.arrayBuffer());
					const dataPrefix = dataStr.slice(0, 10);
					const nomeComData = `${dataPrefix}-${file.name}`;
					reciboPath = await uploadReciboAndGetUrl(buffer, nomeComData);
				} catch (err) {
					return jsonFieldUploadError("comprovante", err);
				}
			}

			try {
				await updateDespesa(id, {
					conta: conta.trim(),
					descricao: descricao.trim(),
					valor,
					data,
					tipo: tipo.trim(),
					...(reciboPath !== undefined && { recibo_path: reciboPath }),
				});
				return { success: true };
			} catch {
				return jsonFormError(
					"Não foi possível atualizar a despesa. Tente novamente.",
				);
			}
		}

		if (intent === "criar") {
		const conta = formData.get("conta");
		const descricao = formData.get("descricao");
		const valorStr = formData.get("valor");
		const dataStr = formData.get("data");
		const tipo = formData.get("tipo");

		if (
			typeof conta !== "string" ||
			!conta.trim() ||
			typeof descricao !== "string" ||
			!descricao.trim() ||
			typeof valorStr !== "string" ||
			!valorStr ||
			typeof dataStr !== "string" ||
			!dataStr ||
			typeof tipo !== "string" ||
			!tipo.trim()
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

		let reciboPath: string | null = null;
		const file = formData.get("comprovante");
		if (file instanceof File && file.size > 0) {
			try {
				const buffer = Buffer.from(await file.arrayBuffer());
				const dataPrefix = dataStr.slice(0, 10);
				const nomeComData = `${dataPrefix}-${file.name}`;
				reciboPath = await uploadReciboAndGetUrl(buffer, nomeComData);
			} catch (err) {
				return jsonFieldUploadError("comprovante", err);
			}
		}

		try {
			await createDespesa({
				conta: conta.trim(),
				descricao: descricao.trim(),
				valor,
				data,
				tipo: tipo.trim(),
				pago: true,
				recibo_path: reciboPath,
			});
			return { success: true };
		} catch {
			return jsonFormError(
				"Não foi possível cadastrar a despesa. Tente novamente.",
			);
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

export default function Despesas() {
	const { despesas } = useLoaderData<typeof loader>();
	const [editingDespesa, setEditingDespesa] = useState<Despesa | null>(null);

	const resumo = useMemo(() => {
		const hoje = new Date();
		const mesRef = hoje.getMonth() + 1;
		const anoRef = hoje.getFullYear();
		let total = 0;
		let pagas = 0;
		let qtd = 0;
		let qtdAbertas = 0;
		for (const d of despesas) {
			if (!despesaCaiNoMesCivil(d.data, anoRef, mesRef)) continue;
			total += d.valor ?? 0;
			qtd++;
			if (d.pago) pagas += d.valor ?? 0;
			else qtdAbertas++;
		}
		return { total, pagas, abertas: total - pagas, qtd, qtdAbertas };
	}, [despesas]);

	return (
		<Pagina>
			<CabecalhoPagina titulo="Despesas" descricao="Todas as despesas, pagas e a pagar.">
				<DialogNovaDespesa />
			</CabecalhoPagina>
			<FaixaIndicadores colunas={3}>
				<MiniKpi titulo="Total do mês" valor={formatarMoeda(resumo.total)} nota={`${resumo.qtd} lançamentos`} />
				<MiniKpi titulo="Pagas no mês" valor={formatarMoeda(resumo.pagas)} />
				<MiniKpi
					titulo="A pagar no mês"
					valor={formatarMoeda(resumo.abertas)}
					nota={`${resumo.qtdAbertas} ${resumo.qtdAbertas === 1 ? "conta" : "contas"}`}
				/>
			</FaixaIndicadores>
			<DataTable
				columns={getColumns({
					variant: "despesas",
					onEdit: setEditingDespesa,
				})}
				data={despesas}
				getRowId={(row) => row.id}
				onRowClick={setEditingDespesa}
				filterMode="global"
				filterPlaceholder="Filtrar por qualquer campo..."
			/>
			{editingDespesa && (
				<DialogEditarDespesa
					despesa={editingDespesa}
					open={!!editingDespesa}
					onClose={() => setEditingDespesa(null)}
				/>
			)}
		</Pagina>
	);
}
