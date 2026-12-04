import { Outlet } from "react-router";
import type { Route } from "./+types/_layout";
import {
	SidebarInset,
	SidebarProvider,
	SidebarTrigger,
	useSidebar,
} from "~/components/ui/sidebar";
import { AppSidebar } from "~/components/app-sidebar";

/** Lê o cookie que a sidebar grava ao abrir/recolher, pra manter a escolha ao recarregar. */
export function loader({ request }: Route.LoaderArgs) {
	const cookie = request.headers.get("Cookie") ?? "";
	const estado = /(?:^|;\s*)sidebar_state=(true|false)/.exec(cookie)?.[1];
	return { sidebarAberta: estado !== "false" };
}

export default function Layout({ loaderData }: Route.ComponentProps) {
	return (
		<SidebarProvider defaultOpen={loaderData.sidebarAberta}>
			<AppSidebar />
			<SidebarInset>
				<header className='sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b bg-background/80 px-4 backdrop-blur'>
					<SidebarTrigger className='-ml-1' title='Recolher/expandir menu (⌘B)' />
					<div className='h-5 w-px bg-border' />
					<LogoTopo />
				</header>
				<div className='flex-1 overflow-auto bg-muted/30 p-4 md:p-6'>
					<Outlet />
				</div>
			</SidebarInset>
		</SidebarProvider>
	);
}

/** Logo no topo só quando o menu está recolhido (aberto, ele já aparece no menu). */
function LogoTopo() {
	const { state, isMobile } = useSidebar();
	return (
		<span className='flex items-center gap-2'>
			{state === "collapsed" || isMobile ? (
				<img src='/logo_quattor.webp' alt='Quattor ADM' className='h-8 w-auto object-contain' />
			) : null}
			<span className='text-sm font-medium text-muted-foreground'>Financeiro</span>
		</span>
	);
}
