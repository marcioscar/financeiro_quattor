import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
	route("api/alerta-vencimentos", "routes/api.alerta-vencimentos.ts"),
	layout("routes/_layout.tsx", [index("routes/home.tsx"),
        route("despesas", "routes/despesas.tsx"),
        route("receitas", "routes/receitas.tsx"),
        route("folha", "routes/folha.tsx"),
        route("treinos", "routes/treinos.tsx"),
        route("treinos/pdf", "routes/treinos.pdf.tsx"),
        route("ponto/pdf", "routes/ponto.pdf.tsx"),
        route("ponto/espelho-pdf", "routes/ponto.espelho-pdf.tsx"),
        route("ponto/espelho-todos-pdf", "routes/ponto.espelho-todos-pdf.tsx"),
        route("cancelamentos", "routes/cancelamentos.tsx"),
        route("repasse-professores", "routes/repasse-professores.tsx"),
        route("repasse-professores.pdf", "routes/repasse-professores.pdf.tsx"),
        route("contas", "routes/contas.tsx"),
        route("ponto", "routes/ponto.tsx"),
        route("notas-fiscais", "routes/notas-fiscais.tsx"),
        route("conciliacao", "routes/conciliacao.tsx"),
        route("fluxo_caixa", "routes/fluxo_caixa.tsx"),
        route("*", "routes/not-found.tsx"),
    ]),
] satisfies RouteConfig;