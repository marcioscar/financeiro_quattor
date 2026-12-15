import { useState } from "react";
import { Link, useLocation } from "react-router";
import {
	BanknoteArrowDown,
	BanknoteArrowUp,
	ChevronRight,
	CircleX,
	Clock,
	CreditCard,
	Dumbbell,
	GraduationCap,
	HandCoins,
	LayoutDashboard,
	ReceiptText,
	TrendingUp,
	UserPen,
	type LucideIcon,
} from "lucide-react";
import {
	Sidebar,
	SidebarContent,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarRail,
	useSidebar,
} from "~/components/ui/sidebar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "~/components/ui/collapsible";

type ItemMenu = { titulo: string; url: string; icone: LucideIcon; cor: string };
type GrupoMenu = { titulo: string; itens: ItemMenu[] };

const GRUPOS: GrupoMenu[] = [
	{
		titulo: "Financeiro",
		itens: [
			{ titulo: "Receitas", url: "/receitas", icone: BanknoteArrowUp, cor: "text-emerald-600" },
			{ titulo: "Despesas", url: "/despesas", icone: BanknoteArrowDown, cor: "text-rose-600" },
			{ titulo: "Contas a pagar", url: "/contas", icone: HandCoins, cor: "text-amber-600" },
			{ titulo: "Fluxo de caixa", url: "/fluxo_caixa", icone: TrendingUp, cor: "text-teal-600" },
			{ titulo: "Conciliação", url: "/conciliacao", icone: CreditCard, cor: "text-sky-600" },
			{ titulo: "Notas fiscais", url: "/notas-fiscais", icone: ReceiptText, cor: "text-indigo-600" },
		],
	},
	{
		titulo: "Equipe",
		itens: [
			{ titulo: "Folha", url: "/folha", icone: UserPen, cor: "text-blue-600" },
			{ titulo: "Ponto", url: "/ponto", icone: Clock, cor: "text-orange-500" },
			{ titulo: "Repasse professores", url: "/repasse-professores", icone: GraduationCap, cor: "text-violet-600" },
		],
	},
	{
		titulo: "Academia",
		itens: [
			{ titulo: "Treinos", url: "/treinos", icone: Dumbbell, cor: "text-yellow-600" },
			{ titulo: "Cancelamentos", url: "/cancelamentos", icone: CircleX, cor: "text-red-500" },
		],
	},
];

function ativo(pathname: string, url: string) {
	return pathname === url || pathname.startsWith(`${url}/`) || pathname.startsWith(`${url}.`);
}

function Item({ item, pathname }: { item: ItemMenu; pathname: string }) {
	const Icone = item.icone;
	return (
		<SidebarMenuItem>
			<SidebarMenuButton tooltip={item.titulo} asChild isActive={ativo(pathname, item.url)}>
				<Link to={item.url}>
					<Icone className={`size-4 ${item.cor}`} />
					<span>{item.titulo}</span>
				</Link>
			</SidebarMenuButton>
		</SidebarMenuItem>
	);
}

/** Grupo que abre e fecha. Começa aberto se tiver a tela atual; recolhido no modo ícone mostra tudo. */
function Grupo({ grupo, pathname }: { grupo: GrupoMenu; pathname: string }) {
	const { state, isMobile } = useSidebar();
	const temAtivo = grupo.itens.some((i) => ativo(pathname, i.url));
	const [aberto, setAberto] = useState(true);
	const soIcones = state === "collapsed" && !isMobile;
	return (
		<Collapsible open={soIcones || aberto || temAtivo} onOpenChange={setAberto} className='group/grupo'>
			<SidebarGroup className='py-1'>
				<SidebarGroupLabel asChild>
					<CollapsibleTrigger tabIndex={0} className='w-full uppercase tracking-wider text-[11px] hover:text-sidebar-foreground'>
						{grupo.titulo}
						<ChevronRight className='ml-auto size-3.5 transition-transform group-data-[state=open]/grupo:rotate-90' />
					</CollapsibleTrigger>
				</SidebarGroupLabel>
				<CollapsibleContent>
					<SidebarGroupContent>
						<SidebarMenu>
							{grupo.itens.map((item) => (
								<Item key={item.url} item={item} pathname={pathname} />
							))}
						</SidebarMenu>
					</SidebarGroupContent>
				</CollapsibleContent>
			</SidebarGroup>
		</Collapsible>
	);
}

export function AppSidebar() {
	const { pathname } = useLocation();

	return (
		<Sidebar collapsible='icon'>
			<SidebarHeader>
				<SidebarMenu>
					<SidebarMenuItem>
						<SidebarMenuButton asChild size='lg'>
							<Link to='/' className='flex items-center gap-2'>
								{/* Logo - visível quando sidebar aberta */}
								<div className='flex min-w-0 flex-1 items-center overflow-hidden group-data-[collapsible=icon]:hidden'>
									<img src='/logo_quattor.webp' alt='Quattor' className='h-8 w-auto object-left' />
								</div>
								{/* Ícone - visível quando sidebar fechada */}
								<div className='hidden size-8 shrink-0 items-center justify-center overflow-hidden group-data-[collapsible=icon]:flex'>
									<img src='/bolas.webp' alt='Quattor' className='size-8 object-contain' />
								</div>
							</Link>
						</SidebarMenuButton>
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarHeader>
			<SidebarContent className='gap-0'>
				<SidebarGroup className='pb-1'>
					<SidebarMenu>
						<Item
							item={{ titulo: "Painel", url: "/", icone: LayoutDashboard, cor: "text-slate-700" }}
							pathname={pathname === "/" ? "/" : "-"}
						/>
					</SidebarMenu>
				</SidebarGroup>
				{GRUPOS.map((g) => (
					<Grupo key={g.titulo} grupo={g} pathname={pathname} />
				))}
			</SidebarContent>
			<SidebarRail />
		</Sidebar>
	);
}
