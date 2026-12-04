import { db } from "~/db.server";

export async function getCancelamentos() {
	return db.cancelamentos.findMany({
		orderBy: { data_limite: "asc" },
	});
}

export async function updateCancelamento(
	id: string,
	data: {
		cancelado?: boolean;
		recibo?: string | null;
	},
) {
	let dataConclusao: Date | null | undefined;

	if (typeof data.cancelado === "boolean") {
		const atual = await db.cancelamentos.findUnique({
			where: { id },
			select: { cancelado: true, data_conclusao: true },
		});

		if (data.cancelado) {
			const jaConcluido = atual?.cancelado === true;
			dataConclusao =
				jaConcluido && atual?.data_conclusao
					? new Date(atual.data_conclusao)
					: new Date();
		} else {
			dataConclusao = null;
		}
	}

	return db.cancelamentos.update({
		where: { id },
		data: {
			...data,
			...(dataConclusao !== undefined && { data_conclusao: dataConclusao }),
		},
	});
}

/**
 * Cancelamentos solicitados no mês (fichas de cancelamento do recepcao, na
 * mesma coleção `cancelamentos`), sem os revertidos. `data_solicitacao` é a
 * meia-noite de Brasília em UTC, então o mês vai de 03:00 UTC do dia 1 a
 * 03:00 UTC do dia 1 seguinte.
 */
export async function contarCancelamentosNoMes(ano: number, mes: number): Promise<{ total: number; erro?: string }> {
	try {
		const r = (await db.$runCommandRaw({
			count: "cancelamentos",
			query: {
				data_solicitacao: {
					$gte: { $date: new Date(Date.UTC(ano, mes - 1, 1, 3)).toISOString() },
					$lt: { $date: new Date(Date.UTC(ano, mes, 1, 3)).toISOString() },
				},
				revertidoEm: null,
			},
		})) as { n: number };
		return { total: r.n };
	} catch (e) {
		return { total: 0, erro: e instanceof Error ? e.message : String(e) };
	}
}
