import { Link, useLocation } from "react-router";
import { Home, GraduationCap, CreditCard, TrendingUp } from "lucide-react";
import {
	Sidebar,
	SidebarContent,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarRail,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
} from "~/components/ui/sidebar";
import {
	BanknoteArrowUp,
	BanknoteArrowDown,
	ShoppingCart,
	UserPen,
	Clock,
	HandCoins,
	CircleX,
	Dumbbell,
	ReceiptText,
} from "lucide-react";

export function AppSidebar() {
	const location = useLocation();

	return (
		<Sidebar collapsible='icon'>
			<SidebarHeader>
				<SidebarMenu>
					<SidebarMenuItem>
						<SidebarMenuButton asChild size='lg'>
							<Link to='/' className='flex items-center gap-2'>
								{/* Logo - visível quando sidebar aberta */}
								<div className='flex min-w-0 flex-1 items-center overflow-hidden  group-data-[collapsible=icon]:hidden'>
									<img
										src='/logo_quattor.webp'
										alt='Quattor'
										className='h-8 w-auto object-left'
									/>
								</div>
								{/* Ícone - visível quando sidebar fechada */}
								<div className='hidden size-8 shrink-0 items-center justify-center overflow-hidden  group-data-[collapsible=icon]:flex'>
									<img
										src='/bolas.webp'
										alt='Quattor'
										className='size-8 object-contain'
									/>
								</div>
							</Link>
						</SidebarMenuButton>
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarHeader>
			<SidebarContent>
				<SidebarGroup>
					<SidebarGroupLabel>Navegação</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Home' asChild isActive={location.pathname === "/"}>
									<Link to='/'>
										<Home />
										<span>Home</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Despesas'
									asChild
									isActive={location.pathname === "/despesas"}>
									<Link to='/despesas'>
										<BanknoteArrowDown className='size-4 text-red-600' />
										<span>Despesas</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Contas a pagar'
									asChild
									isActive={location.pathname === "/contas"}>
									<Link to='/contas'>
										<HandCoins className='size-4 text-green-600' />
										<span>Contas a pagar</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Receitas'
									asChild
									isActive={location.pathname === "/receitas"}>
									<Link to='/receitas'>
										<BanknoteArrowUp className='size-4 text-green-600' />
										<span>Receitas</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Folha'
									asChild
									isActive={location.pathname === "/folha"}>
									<Link to='/folha'>
										<UserPen className='size-4 text-blue-600' />
										<span>Folha</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Treinos'
									asChild
									isActive={location.pathname === "/treinos"}>
									<Link to='/treinos'>
										<Dumbbell className='size-4 text-yellow-600' />
										<span>Treinos</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Ponto'
									asChild
									isActive={location.pathname === "/ponto"}>
									<Link to='/ponto'>
										<Clock className='size-4 text-orange-400-600' />
										<span>Ponto</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Repasse professores'
									asChild
									isActive={location.pathname === "/repasse-professores"}>
									<Link to='/repasse-professores'>
										<GraduationCap className='size-4 text-emerald-600' />
										<span>Repasse professores</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Cancelamentos'
									asChild
									isActive={location.pathname === "/cancelamentos"}>
									<Link to='/cancelamentos'>
										<CircleX className='size-4 text-orange-400-600' />
										<span>Cancelamentos</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Notas Fiscais'
									asChild
									isActive={location.pathname === "/notas-fiscais"}>
									<Link to='/notas-fiscais'>
										<ReceiptText className='size-4 text-green-600' />
										<span>Notas Fiscais</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Conciliação'
									asChild
									isActive={location.pathname === "/conciliacao"}>
									<Link to='/conciliacao'>
										<CreditCard className='size-4 text-sky-600' />
										<span>Conciliação</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
							<SidebarMenuItem>
								<SidebarMenuButton
									tooltip='Fluxo de caixa'
									asChild
									isActive={location.pathname === "/fluxo_caixa"}>
									<Link to='/fluxo_caixa'>
										<TrendingUp className='size-4 text-teal-600' />
										<span>Fluxo de caixa</span>
									</Link>
								</SidebarMenuButton>
							</SidebarMenuItem>
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
			</SidebarContent>
			<SidebarRail />
		</Sidebar>
	);
}
