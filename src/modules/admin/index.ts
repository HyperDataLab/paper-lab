import { lazy } from 'react';
import { FileText, ShieldCheck } from 'lucide-react';
import type { ModuleDefinition } from '@/app/moduleTypes';
const module: ModuleDefinition = {
  id: 'admin-requests',
  label: 'Duyệt yêu cầu',
  icon: ShieldCheck,
  path: '/admin/requests',
  group: 'system',
  order: 5,
  status: 'ready',
  adminOnly: true,
  page: lazy(() => import('./RequestsPage')),
};
export default module;

export const adminFulltext: ModuleDefinition = {
  id: 'admin-fulltext',
  label: 'Full text',
  icon: FileText,
  path: '/admin/fulltext',
  group: 'system',
  order: 5.5,
  status: 'ready',
  adminOnly: true,
  page: lazy(() => import('./FulltextPage')),
};
