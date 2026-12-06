import { AdminGate } from './AdminGate';
import { RequestList } from './RequestList';

/** Admin screen: experiment-fact requests from other systems. Only the lab server decides who may see it. */
export default function RequestsPage() {
  return (
    <AdminGate title="Duyệt yêu cầu">
      <RequestList />
    </AdminGate>
  );
}
