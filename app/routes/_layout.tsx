import { Outlet } from "react-router";
import type { Route } from "./+types/_layout";
import {
	SidebarInset,
	SidebarProvider,
	SidebarTrigger,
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
				<header className='flex h-16 shrink-0 items-center gap-2 px-4'>
					<SidebarTrigger className='-ml-1' title='Recolher/expandir menu (⌘B)' />
					<h1 className='flex flex-1 mt-4 justify-center'>
						<img
							src='/logo_quattor.webp'
							alt='Quattor ADM'
							className='h-14 w-auto object-contain'
						/>
					</h1>
				</header>
				<div className='flex-1 overflow-auto p-4'>
					<Outlet />
				</div>
			</SidebarInset>
		</SidebarProvider>
	);
}
