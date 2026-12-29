// An image, large: the small picture at the original's size until that one is here (originalFile.ts).
import { Modal } from "@rightplace/ui";
import { useOriginalFile } from "./originalFile";
import type { FetchedFile } from "./taskAttachments";
import "./largeImage.css";

export interface LargeImageProps {
  name: string;
  path: string;
  small: string | null | undefined;
  /** The original's width. */
  width?: number | null;
  fetch(): Promise<FetchedFile>;
  onClose(): void;
}

export function LargeImage({ name, onClose, ...image }: LargeImageProps) {
  return (
    <Modal open onClose={onClose} size="xl" aria-label={name} className="comp-task-large-image">
      <Modal.Header>{name}</Modal.Header>
      <Modal.Body><Shown name={name} {...image} /></Modal.Body>
    </Modal>
  );
}

function Shown({ name, path, small, width, fetch }: Omit<LargeImageProps, "onClose">) {
  const { url, note } = useOriginalFile(path, fetch, true);
  const src = url ?? small;
  return (
    <>
      {src && <img className="comp-task-large-image__img" src={src} alt={name} style={width ? { width } : undefined} />}
      {note && <div className="comp-task-large-image__note" role="status">{note}</div>}
    </>
  );
}
