import { useState, useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import {
    MoreHorizontal,
    Pencil,
    Trash2,
    Plus,
    Share2,
} from "lucide-react"

import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
    SidebarGroup,
    SidebarGroupLabel,
    SidebarMenu,
    SidebarMenuAction,
    SidebarMenuButton,
    SidebarMenuItem,
    useSidebar,
    useSidebarSide,
} from "@/components/ui/sidebar"
import { PROJECT_COLORS, type Project } from '../types/models'
import { PROJECT_ICONS } from './ProjectModal'
import { useAuth } from './auth/useAuth'
import { BluetBridgeService } from '../services/bluet-bridge-service'
import { ToastManager } from './Toast'
import type { BluetSharedRef } from '../types/bluet'
import { bluetErrorMessage } from './bluet/bluet-error-message'
import { useBluetShareGate } from './bluet/BluetShareGate'
import { ProBadge } from './auth/ProBadge'
import { isolateBidi } from '@/i18n/bidi'

interface NavProjectsProps {
    projects: Project[];
    activeProjectId: string | null;
    onSelectProject: (projectId: string | null) => void;
    onCreateProject: () => void;
    onEditProject: (project: Project) => void;
    onDeleteProject: (projectId: string) => void;
}

export function NavProjects({
    projects,
    activeProjectId,
    onSelectProject,
    onCreateProject,
    onEditProject,
    onDeleteProject,
}: NavProjectsProps) {
    const { t } = useTranslation()
    const { isMobile } = useSidebar()
    const sidebarSide = useSidebarSide()
    const { isPro, isLoggedIn } = useAuth()
    const { shareOrExplain, shareGateDialog } = useBluetShareGate({ isPro, isLoggedIn })
    const [sharedRefs, setSharedRefs] = useState<BluetSharedRef[]>([])
    const menuTriggers = useRef(new Map<string, HTMLButtonElement>())

    useEffect(() => {
        BluetBridgeService.getSharedRefs().then(setSharedRefs)
    }, [])

    const sharedProjectIds = new Set(sharedRefs.filter(ref => ref.type === 'project').map(ref => ref.id))

    const handleShareProject = async (project: Project) => {
        const connected = await BluetBridgeService.isConnected()
        if (!connected) {
            ToastManager.getInstance().info(t('navigation.projects.connectBluetFirst'))
            return
        }

        const groups = await (await import('../utils/storage')).Storage.get<import('../types/models').TabGroup[]>('groups') || []
        const isAlreadyShared = sharedProjectIds.has(project.id)
        const result = await BluetBridgeService.shareProject(project, groups)

        if (result.success) {
            const url = result.fullUrl || result.pageUrl || ''
            ToastManager.getInstance().success(
                isAlreadyShared
                    ? t('navigation.projects.updatedOnBluet', { url: isolateBidi(url, 'ltr') })
                    : t('navigation.projects.sharedToBluet', { url: isolateBidi(url, 'ltr') })
            )
            if (result.fullUrl) {
                chrome.tabs.create({ url: result.fullUrl })
            }
            if (result.skippedCount) {
                ToastManager.getInstance().info(
                    t('components.bluetConnection.skippedTabs', { count: result.skippedCount })
                )
            }
            setSharedRefs(await BluetBridgeService.getSharedRefs())
        } else {
            ToastManager.getInstance().error(t('navigation.projects.shareFailed', {
                message: isolateBidi(bluetErrorMessage(key => t(key), result, t('common.unknownError'))),
            }))
        }
    }

    return (
        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
            <SidebarGroupLabel className="flex items-center justify-between pe-2">
                <span>{t('navigation.projects.label')}</span>
                <button
                    onClick={onCreateProject}
                    className="p-1 rounded-full hover:bg-sidebar-accent transition-colors"
                    title={t('navigation.projects.newProject')}
                >
                    <Plus className="w-4 h-4" />
                </button>
            </SidebarGroupLabel>
            <SidebarMenu>
                {/* Project list */}
                {projects.map((project) => {
                    const IconComponent = PROJECT_ICONS[project.icon] || PROJECT_ICONS.folder;
                    const isActive = activeProjectId === project.id;

                    return (
                        <SidebarMenuItem key={project.id}>
                            <SidebarMenuButton
                                onClick={() => onSelectProject(isActive ? null : project.id)}
                                className={isActive ? 'bg-sidebar-accent' : ''}
                            >
                                <IconComponent
                                    className="w-4 h-4"
                                    style={{ color: PROJECT_COLORS[project.color] }}
                                />
                                <bdi dir="auto" className="truncate">{project.name}</bdi>
                            </SidebarMenuButton>
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <SidebarMenuAction showOnHover ref={button => {
                                        if (button) menuTriggers.current.set(project.id, button)
                                        else menuTriggers.current.delete(project.id)
                                    }}>
                                        <MoreHorizontal />
                                        <span className="sr-only">{t('navigation.projects.more')}</span>
                                    </SidebarMenuAction>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent
                                    className="w-64 max-w-[calc(100vw-1rem)] rounded-lg"
                                    side={isMobile ? "bottom" : sidebarSide === "left" ? "right" : "left"}
                                    align={isMobile ? "end" : "start"}
                                >
                                    <DropdownMenuItem onClick={() => onEditProject(project)}>
                                        <Pencil className="text-muted-foreground" />
                                        <span>{t('navigation.projects.editProject')}</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onSelect={() => shareOrExplain(
                                        () => handleShareProject(project),
                                        menuTriggers.current.get(project.id) ?? null,
                                    )}>
                                        <Share2 className="text-muted-foreground" />
                                        <span className="min-w-0">{t(sharedProjectIds.has(project.id)
                                            ? 'navigation.projects.updateOnBluet' : 'navigation.projects.shareToBluet')}</span>
                                        {!sharedProjectIds.has(project.id) && <ProBadge className="ms-auto shrink-0" />}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                        onClick={() => onDeleteProject(project.id)}
                                        className="text-danger focus:text-danger"
                                    >
                                        <Trash2 className="text-danger" />
                                        <span>{t('navigation.projects.deleteProject')}</span>
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </SidebarMenuItem>
                    );
                })}

                {/* Empty state */}
                {projects.length === 0 && (
                    <SidebarMenuItem>
                        <SidebarMenuButton
                            onClick={onCreateProject}
                            className="text-sidebar-foreground/70"
                        >
                            <Plus className="w-4 h-4" />
                            <span>{t('navigation.projects.createFirst')}</span>
                        </SidebarMenuButton>
                    </SidebarMenuItem>
                )}
            </SidebarMenu>
            {shareGateDialog}
        </SidebarGroup>
    )
}
