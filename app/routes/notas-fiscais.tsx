import { useRef } from "react";
import { CabecalhoPagina, FaixaIndicadores, GradeKpis, Kpi, MiniKpi, Pagina } from "~/components/pagina";
import { useFetcher, useSearchParams } from "react-router";
import {
	AlertCircle,
	FileWarning,
	History,
	ReceiptText,
	Upload,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { DataTable } from "~/components/desp-table";
import { getColumnsNotasFiscais } from "~/components/notas-fiscais/columns-notas-fiscais";
import { getResumoNotasFiscaisMes } from "~/models/notas-fiscais.server";
import {
	getTotalVendasStoneDoMes,
	importarVendasStone,
} from "~/models/vendas-stone.server";
import type { Route } from "./+types/notas-fiscais";

const MESES = [
	{ valor: 1, label: "Janeiro" },
	{ valor: 2, label: "Fevereiro" },
	{ valor: 3, label: "Março" },
	{ valor: 4, label: "Abril" },
	{ valor: 5, label: "Maio" },
	{ valor: 6, label: "Junho" },
	{ valor: 7, label: "Julho" },
	{ valor: 8, label: "Agosto" },
	{ valor: 9, label: "Setembro" },
	{ valor: 10, label: "Outubro" },
	{ valor: 11, label: "Novembro" },
	{ valor: 12, label: "Dezembro" },
];

const formatadorMoeda = new Intl.NumberFormat("pt-BR", {
	style: "currency",
	currency: "BRL",
});

function obterAnosDisponiveis(): number[] {
	const anoAtual = new Date().getFullYear();
	return [anoAtual - 1, anoAtual, anoAtual + 1];
}

function parseMesAno(
	mesParam: string | null,
	anoParam: string | null,
): { mes: number; ano: number } {
	const hoje = new Date();
	const mes = mesParam ? Number.parseInt(mesParam, 10) : hoje.getMonth() + 1;
	const ano = anoParam ? Number.parseInt(anoParam, 10) : hoje.getFullYear();
	return {
		mes: mes >= 1 && mes <= 12 ? mes : hoje.getMonth() + 1,
		ano: ano >= 2000 && ano <= 2100 ? ano : hoje.getFullYear(),
	};
}

export async function action({ request }: Route.ActionArgs) {
	if (request.method !== "POST") return null;

	const formData = await request.formData();
	if (formData.get("intent") !== "importar-stone") return null;

	const file = formData.get("arquivo");
	if (!(file instanceof File) || file.size === 0) {
		return { error: "Selecione o arquivo CSV exportado pela Stone." };
	}
	if (!file.name.toLowerCase().endsWith(".csv")) {
		return { error: "Formato inválido. Envie o arquivo .csv da Stone." };
	}

	try {
		const buffer = Buffer.from(await file.arrayBuffer());
		const resultado = await importarVendasStone(buffer);
		return { success: true, ...resultado };
	} catch (err) {
		const msg =
			err instanceof Error ? err.message : "Erro ao importar o arquivo.";
		return { error: msg };
	}
}

export async function loader({ request }: Route.LoaderArgs) {
	const url = new URL(request.url);
	const { mes, ano } = parseMesAno(
		url.searchParams.get("mes"),
		url.searchParams.get("ano"),
	);

	const [resumo, stone] = await Promise.all([
		getResumoNotasFiscaisMes(mes, ano),
		getTotalVendasStoneDoMes(mes, ano),
	]);

	return { resumo, stone };
}

export default function NotasFiscais({ loaderData }: Route.ComponentProps) {
	const { resumo, stone } = loaderData;
	const [searchParams, setSearchParams] = useSearchParams();
	const fetcher = useFetcher<{
		success?: boolean;
		error?: string;
		inseridas?: number;
		ignoradas?: number;
	}>();
	const fileInputRef = useRef<HTMLInputElement>(null);

	function atualizarFiltro(chave: "mes" | "ano", valor: string) {
		const params = new URLSearchParams(searchParams);
		params.set(chave, valor);
		setSearchParams(params);
	}

	const diferenca = stone.totalBruto - resumo.valorTotal;

	return (
		<Pagina>
			<CabecalhoPagina titulo="Notas fiscais" descricao="Notas de serviço emitidas pelo recepcao no mês.">
					<Select
						value={String(resumo.mes)}
						onValueChange={(v) => atualizarFiltro("mes", v)}>
						<SelectTrigger className="w-[160px]">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{MESES.map((m) => (
								<SelectItem key={m.valor} value={String(m.valor)}>
									{m.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					<Select
						value={String(resumo.ano)}
						onValueChange={(v) => atualizarFiltro("ano", v)}>
						<SelectTrigger className="w-[100px]">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{obterAnosDisponiveis().map((a) => (
								<SelectItem key={a} value={String(a)}>
									{a}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					<fetcher.Form method="post" encType="multipart/form-data">
						<input type="hidden" name="intent" value="importar-stone" />
						<input
							ref={fileInputRef}
							type="file"
							name="arquivo"
							accept=".csv"
							className="hidden"
							onChange={(e) => {
								const form = e.target.form;
								if (form && e.target.files?.[0]) {
									fetcher.submit(form, { method: "post", encType: "multipart/form-data" });
								}
							}}
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => fileInputRef.current?.click()}
							disabled={fetcher.state !== "idle"}>
							<Upload className="mr-2 size-4" />
							{fetcher.state !== "idle" ? "Importando..." : "Importar CSV Stone"}
						</Button>
					</fetcher.Form>
			</CabecalhoPagina>

			{fetcher.data?.error && (
				<Alert variant="destructive">
					<AlertCircle className="size-4" />
					<AlertTitle>Erro ao importar CSV da Stone</AlertTitle>
					<AlertDescription>{fetcher.data.error}</AlertDescription>
				</Alert>
			)}
			{fetcher.data?.success && fetcher.state === "idle" && (
				<Alert>
					<Upload className="size-4" />
					<AlertTitle>Importação concluída</AlertTitle>
					<AlertDescription>
						{fetcher.data.inseridas} venda(s) nova(s) gravada(s)
						{fetcher.data.ignoradas
							? `, ${fetcher.data.ignoradas} já importada(s) anteriormente (ignorada(s))`
							: ""}
						.
					</AlertDescription>
				</Alert>
			)}

			<GradeKpis colunas={3}>
				<Kpi
					titulo="Valor total emitido"
					icone={ReceiptText}
					tom="azul"
					valor={formatadorMoeda.format(resumo.valorTotal)}
					linha={<span>{resumo.quantidade} {resumo.quantidade === 1 ? "nota emitida" : "notas emitidas"} no mês</span>}
				/>
				<Kpi
					titulo="Recusadas pela prefeitura"
					icone={FileWarning}
					tom={resumo.comErro ? "vermelho" : "cinza"}
					valor={resumo.comErro}
					valorClasse={resumo.comErro ? "text-rose-600" : ""}
					linha={<span>emissões com erro no mês (corrigir no recepcao)</span>}
				/>
				<Kpi
					titulo="Histórico da EVO"
					icone={History}
					tom="cinza"
					valor={resumo.daEvo}
					linha={<span>notas antigas, de antes de a EVO ser desativada</span>}
				/>
			</GradeKpis>

			<FaixaIndicadores colunas={3}>
				<MiniKpi
					titulo="Vendido na Stone"
					valor={formatadorMoeda.format(stone.totalBruto)}
					nota={`${stone.quantidade} ${stone.quantidade === 1 ? "venda aprovada" : "vendas aprovadas"}, valor bruto`}
				/>
				<MiniKpi titulo="Notas fiscais emitidas" valor={formatadorMoeda.format(resumo.valorTotal)} />
				<MiniKpi
					titulo="Diferença (Stone − NF)"
					valor={formatadorMoeda.format(diferenca)}
					valorClasse={Math.abs(diferenca) < 0.01 ? "" : diferenca > 0 ? "text-orange-600" : "text-rose-600"}
					nota="positivo = vendido sem nota ainda"
				/>
			</FaixaIndicadores>

			<DataTable
				columns={getColumnsNotasFiscais()}
				data={resumo.notas}
				filterColumn="nomeCliente"
				filterPlaceholder="Filtrar por cliente..."
			/>
		</Pagina>
	);
}
