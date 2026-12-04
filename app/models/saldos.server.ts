import { db } from "~/db.server";
import { dataDoDiaISO } from "~/lib/despesas-calendar";

/** Saldos informados pelo usuário (bancos e dinheiro em caixa): ponto de partida do fluxo. */
export type Saldo = { conta: string; valor: number; data: string };

export async function getSaldos(): Promise<Saldo[]> {
	const saldos = await db.saldos.findMany({ orderBy: { conta: "asc" } });
	return saldos.map((s) => ({ conta: s.conta, valor: s.valor, data: s.data.toISOString().slice(0, 10) }));
}

/** Substitui a lista inteira de saldos pelo que veio da tela. */
export async function salvarSaldos(lista: Saldo[]) {
	const validos = lista.flatMap((s) => {
		const conta = s.conta.trim();
		const ok = /^\d{4}-\d{2}-\d{2}$/.test(s.data);
		return conta && ok && Number.isFinite(s.valor)
			? [{ conta, valor: s.valor, data: dataDoDiaISO(s.data), atualizadoEm: new Date() }]
			: [];
	});
	await db.saldos.deleteMany({});
	if (validos.length) await db.saldos.createMany({ data: validos });
}
