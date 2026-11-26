import { useParams } from 'react-router-dom';
import { TaskDetailView } from '../components/task/TaskDetail';

/** Full-page task view at /t/:taskId (also accepts custom IDs like AHN-12). */
export default function TaskPage() {
  const { taskId } = useParams();
  return (
    <div className="h-full min-h-0">
      <TaskDetailView key={taskId} taskId={taskId!} mode="page" />
    </div>
  );
}
