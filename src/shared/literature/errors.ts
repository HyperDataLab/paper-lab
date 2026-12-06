import { OPENALEX_KEY_HINT } from '@/shared/scholar/openAlexRequest';

export type LiteratureErrorCode = 'network' | 'rate_limited' | 'upstream' | 'invalid_input' | 'failed';

export class LiteratureError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: LiteratureErrorCode,
    message: string,
    public readonly retryAfter: number | null = null,
    public readonly needsOpenAlexKey = false,
  ) {
    super(message);
    this.name = 'LiteratureError';
  }
}

export function literatureErrorMessage(error: unknown): string {
  if (error instanceof LiteratureError) {
    if (error.needsOpenAlexKey) return OPENALEX_KEY_HINT;
    switch (error.code) {
      case 'network':
        return 'Không thể kết nối máy chủ nghiên cứu.';
      case 'rate_limited':
        return error.retryAfter === null
          ? 'Quá nhiều yêu cầu. Vui lòng thử lại sau.'
          : `Quá nhiều yêu cầu. Thử lại sau ${error.retryAfter} giây.`;
      case 'invalid_input':
        return 'Dữ liệu gửi tới công cụ không hợp lệ.';
      case 'upstream':
        return 'Dịch vụ nghiên cứu đang gặp sự cố.';
    }
  }
  return 'Không thể chạy công cụ nghiên cứu.';
}
