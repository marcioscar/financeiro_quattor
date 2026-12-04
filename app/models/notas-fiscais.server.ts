/**
 * Notas fiscais de saída do mês.
 *
 * Desde out/2026 as notas são emitidas pelo recepcao (Focus NFe), na coleção
 * `NotaFiscal` do mesmo banco: daqui só se LÊ, por consulta crua. As notas
 * anteriores vieram da EVO (eNotas) e ficaram gravadas em `notas_fiscais_mes`;
 * a EVO foi desativada, então esse histórico só é lido, nunca mais buscado.
 */
import { db } from "~/db.server";

export type NotaFiscalSaida = {
	id: string;
	origem: "recepcao" | "evo";
	tipo: string | null;
	numero: string | null;
	status: string | null;
	/** ISO */
	dataEmissao: string | null;
	nomeCliente: string | null;
	valorTotal: number;
	linkDownloadPDF: string | null;
};

export interface ResumoNotasFiscaisMes {
	mes: number;
	ano: number;
	quantidade: number;
	valorTotal: number;
	notas: NotaFiscalSaida[];
	/** Notas do recepcao no mês que a prefeitura recusou (status erro_autorizacao). */
	comErro: number;
	/** Quantas das notas vieram do histórico da EVO. */
	daEvo: number;
}

type NotaRecepcao = {
	_id: { $oid: string } | string;
	numeroNfse?: string | null;
	status: string;
	criadoEm: { $date: string } | string;
	nomeTomador?: string | null;
	valorServicoCentavos: number;
	urlPdf?: string | null;
};

/** Início do mês civil de Brasília (03:00 UTC do dia 1). */
function inicioMesBrasilia(ano: number, mes: number) {
	return new Date(Date.UTC(ano, mes - 1, 1, 3));
}

function lerData(v: { $date: string } | string) {
	return typeof v === "string" ? v : v.$date;
}

async function notasDoRecepcao(mes: number, ano: number) {
	const r = (await db.$runCommandRaw({
		aggregate: "NotaFiscal",
		pipeline: [
			{
				$match: {
					ambiente: "producao",
					status: { $in: ["autorizado", "erro_autorizacao"] },
					criadoEm: {
						$gte: { $date: inicioMesBrasilia(ano, mes).toISOString() },
						$lt: { $date: inicioMesBrasilia(ano, mes + 1).toISOString() },
					},
				},
			},
			{
				$project: {
					numeroNfse: 1,
					status: 1,
					criadoEm: 1,
					nomeTomador: 1,
					valorServicoCentavos: 1,
					urlPdf: 1,
				},
			},
		],
		cursor: { batchSize: 100_000 },
		// biome-ignore lint: o tipo do Prisma não aceita o pipeline genérico.
	} as any)) as unknown as { cursor: { firstBatch: NotaRecepcao[] } };
	return r.cursor.firstBatch;
}

export async function getResumoNotasFiscaisMes(mes: number, ano: number): Promise<ResumoNotasFiscaisMes> {
	const [recepcao, historicoEvo] = await Promise.all([
		notasDoRecepcao(mes, ano),
		db.notas_fiscais_mes.findUnique({ where: { notas_fiscais_mes_ano: { mes, ano } } }),
	]);

	const notas: NotaFiscalSaida[] = [];
	for (const n of recepcao) {
		if (n.status !== "autorizado") continue;
		notas.push({
			id: typeof n._id === "string" ? n._id : n._id.$oid,
			origem: "recepcao",
			tipo: "NFS-e",
			numero: n.numeroNfse ?? null,
			status: "Autorizada",
			dataEmissao: lerData(n.criadoEm),
			nomeCliente: n.nomeTomador ?? null,
			valorTotal: n.valorServicoCentavos / 100,
			linkDownloadPDF: n.urlPdf ?? null,
		});
	}
	const daEvo = historicoEvo?.itens ?? [];
	for (const item of daEvo) {
		notas.push({
			id: item.id_evo,
			origem: "evo",
			tipo: item.tipo ?? null,
			numero: item.numero ?? null,
			status: item.status ?? null,
			dataEmissao: item.data_emissao ? item.data_emissao.toISOString() : null,
			nomeCliente: item.nome_cliente ?? null,
			valorTotal: item.valor_total ?? 0,
			linkDownloadPDF: item.link_download_pdf ?? null,
		});
	}
	notas.sort((a, b) => (b.dataEmissao ?? "").localeCompare(a.dataEmissao ?? ""));

	return {
		mes,
		ano,
		quantidade: notas.length,
		valorTotal: notas.reduce((acc, n) => acc + n.valorTotal, 0),
		notas,
		comErro: recepcao.filter((n) => n.status === "erro_autorizacao").length,
		daEvo: daEvo.length,
	};
}
