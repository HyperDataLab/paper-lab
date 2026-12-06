export function FulltextErrorNote({ message, detail }: { message: string; detail: string }) {
  return (
    <div role="alert">
      <p>{message}</p>
      <details>
        <summary>Chi tiết kỹ thuật</summary>
        <p>{detail}</p>
      </details>
    </div>
  );
}
