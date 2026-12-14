import { useState } from "react";
import { useLoaderData, useSearchParams } from "react-router";
import type { Route } from "./+types/contas";
import {
	getContasFiltradas,
	type SituacaoConta,
	createDespesa,
	updateDespesa,
	deleteDespesa,
} from "~/models/despesas.server";
import { uploadReciboAndGetUrl } from "~/models/pocketbase.server";
import { jsonFieldUploadError, jsonFormError } from "~/lib/upload-errors";
import { DataTable } from "~/components/desp-table";
import { getColumns } from "~/components/columns-desp";
import { DialogNovaDespesa } from "~/components/despesas/dialog-nova-despesa";
import { DialogEditarDespesa } from "~/components/despesas/dialog-editar-despesa";
import { CabecalhoPagina, Pagina } from "~/components/pagina";
import type { Despesa } from "~/components/columns-desp";
import { Input } from "~/components/ui/input";
import { Button } from "~/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "~/components/ui/select";

const SITUACOES: { valor: SituacaoConta; rotulo: string }[] = [
	{ valor: "abertas", rotulo: "Em aberto" },
	{ valor: "pagas", rotulo: "Pagas" },
	{ valor: "todas", rotulo: "Todas" },
];

const DIA = /^\d{4}-\d{2}-\d{2}$/;

/** Padrão: o ano corrente inteiro, só as em aberto (como era antes dos filtros). */
function filtrosPadrao() {
	const ano = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }).slice(0, 4);
	return { de: `${ano}-01-01`, ate: `${ano}-12-31`, situacao: "abertas" as SituacaoConta };
}

export async function loader({ request }: Route.LoaderArgs) {
	const url = new URL(request.url);
	const padrao = filtrosPadrao();
	const deParam = url.searchParams.get("de") ?? "";
	const ateParam = url.searchParams.get("ate") ?? "";
	const situacaoParam = url.searchParams.get("situacao");
	const de = DIA.test(deParam) ? deParam : padrao.de;
	const ate = DIA.test(ateParam) ? ateParam : padrao.ate;
	const situacao = SITUACOES.some((s) => s.valor === situacaoParam)
		? (situacaoParam as SituacaoConta)
		: padrao.situacao;
	const contas = await getContasFiltradas(de, ate, situacao);
	return { contas, filtros: { de, ate, situacao }, padrao };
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
				return { error: "Erro ao excluir conta" };
			}
		}
		return { error: "ID inválido" };
	}

	if (intent === "editar_conta_pagar") {
		const id = formData.get("id");
		const conta = formData.get("conta");
		const descricao = formData.get("descricao");
		const valorStr = formData.get("valor");
		const dataStr = formData.get("data");
		const tipo = formData.get("tipo");
		const pagoStr = formData.get("pago");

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

		let boletoPath: string | undefined;
		const boletoFile = formData.get("boleto");
		if (boletoFile instanceof File && boletoFile.size > 0) {
			try {
				const buffer = Buffer.from(await boletoFile.arrayBuffer());
				const dataPrefix = dataStr.slice(0, 10);
				const nomeComData = `${dataPrefix}-boleto-${boletoFile.name}`;
				boletoPath = await uploadReciboAndGetUrl(buffer, nomeComData);
			} catch (err) {
				return jsonFieldUploadError("boleto", err);
			}
		}

		let reciboPath: string | undefined;
		const comprovanteFile = formData.get("comprovante");
		if (comprovanteFile instanceof File && comprovanteFile.size > 0) {
			try {
				const buffer = Buffer.from(await comprovanteFile.arrayBuffer());
				const dataPrefix = dataStr.slice(0, 10);
				const nomeComData = `${dataPrefix}-comprovante-${comprovanteFile.name}`;
				reciboPath = await uploadReciboAndGetUrl(buffer, nomeComData);
			} catch (err) {
				return jsonFieldUploadError("comprovante", err);
			}
		}

		const pago = pagoStr === "true";

		try {
			await updateDespesa(id, {
				conta: conta.trim(),
				descricao: descricao.trim(),
				valor,
				data,
				tipo: tipo.trim(),
				pago,
				...(boletoPath !== undefined && { boleto_path: boletoPath }),
				...(reciboPath !== undefined && { recibo_path: reciboPath }),
			});
			return { success: true };
		} catch {
			return jsonFormError(
				"Não foi possível atualizar a conta. Tente novamente.",
			);
		}
	}

	if (intent === "criar_conta_pagar") {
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

		let boletoPath: string | null = null;
		const file = formData.get("boleto");
		if (file instanceof File && file.size > 0) {
			try {
				const buffer = Buffer.from(await file.arrayBuffer());
				const dataPrefix = dataStr.slice(0, 10);
				const nomeComData = `${dataPrefix}-${file.name}`;
				boletoPath = await uploadReciboAndGetUrl(buffer, nomeComData);
			} catch (err) {
				return jsonFieldUploadError("boleto", err);
			}
		}

		try {
			await createDespesa({
				conta: conta.trim(),
				descricao: descricao.trim(),
				valor,
				data,
				tipo: tipo.trim(),
				pago: false,
				boleto_path: boletoPath,
			});
			return { success: true };
		} catch {
			return jsonFormError(
				"Não foi possível cadastrar a conta. Tente novamente.",
			);
		}
	}

	return null;
}

export default function Contas() {
	const { contas, filtros, padrao } = useLoaderData<typeof loader>();
	const [editingConta, setEditingConta] = useState<Despesa | null>(null);
	const [searchParams, setSearchParams] = useSearchParams();

	function atualizar(nome: "de" | "ate" | "situacao", valor: string) {
		const params = new URLSearchParams(searchParams);
		if (!valor || valor === padrao[nome]) params.delete(nome);
		else params.set(nome, valor);
		setSearchParams(params, { replace: true });
	}

	const mudouFiltro =
		filtros.de !== padrao.de || filtros.ate !== padrao.ate || filtros.situacao !== padrao.situacao;
	const total = contas.reduce((soma, c) => soma + (c.valor ?? 0), 0);
	const rotuloSituacao = SITUACOES.find((s) => s.valor === filtros.situacao)?.rotulo ?? "";

	return (
		<Pagina>
			<CabecalhoPagina titulo="Contas a pagar" descricao="Contas por vencimento, filtradas por período e situação.">
				<DialogNovaDespesa variant="contas_a_pagar" />
			</CabecalhoPagina>
			<div className="flex flex-wrap items-end gap-3">
				<label className="flex flex-col gap-1 text-xs text-muted-foreground">
					De
					<Input
						type="date"
						className="w-[160px] bg-background"
						value={filtros.de}
						max={filtros.ate}
						onChange={(e) => atualizar("de", e.target.value)}
					/>
				</label>
				<label className="flex flex-col gap-1 text-xs text-muted-foreground">
					Até
					<Input
						type="date"
						className="w-[160px] bg-background"
						value={filtros.ate}
						min={filtros.de}
						onChange={(e) => atualizar("ate", e.target.value)}
					/>
				</label>
				<div className="flex flex-col gap-1 text-xs text-muted-foreground">
					Situação
					<Select value={filtros.situacao} onValueChange={(v) => atualizar("situacao", v)}>
						<SelectTrigger className="w-[140px] bg-background">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{SITUACOES.map((s) => (
								<SelectItem key={s.valor} value={s.valor}>
									{s.rotulo}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				{mudouFiltro ? (
					<Button variant="ghost" onClick={() => setSearchParams({}, { replace: true })}>
						Limpar filtros
					</Button>
				) : null}
				<p className="ml-auto text-sm text-muted-foreground">
					{contas.length} {contas.length === 1 ? "conta" : "contas"} · {rotuloSituacao.toLowerCase()} ·{" "}
					<span className="font-semibold text-foreground tabular-nums">
						{total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
					</span>
				</p>
			</div>
			<DataTable
				columns={getColumns({
					variant: "contas_a_pagar",
					onEdit: setEditingConta,
					mostrarSituacao: true,
				})}
				data={contas}
				getRowId={(row) => row.id}
				onRowClick={setEditingConta}
				filterColumn="conta"
				filterPlaceholder="Filtrar por conta..."
			/>
			{editingConta && (
				<DialogEditarDespesa
					despesa={editingConta}
					open={!!editingConta}
					onClose={() => setEditingConta(null)}
					variant="contas_a_pagar"
				/>
			)}
		</Pagina>
	);
}
