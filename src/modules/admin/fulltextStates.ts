import { Check, CircleAlert, Clock, Download, FileSearch, SearchX } from 'lucide-react';
import type { FulltextState } from '@/core/schemas/fulltext';

export const fulltextStates = {
  queued: { label: 'Đang chờ', icon: Clock },
  downloading: { label: 'Đang tải', icon: Download },
  analysing: { label: 'Đang phân tích', icon: FileSearch },
  ready: { label: 'Sẵn sàng', icon: Check },
  failed: { label: 'Lỗi', icon: CircleAlert },
  not_found: { label: 'Không tìm thấy', icon: SearchX },
} satisfies Record<FulltextState, { label: string; icon: typeof Clock }>;
