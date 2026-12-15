import { Info } from 'lucide-react';
import { ModalTemplate, ModalTemplateSection } from '@/components/ui/modal-template';

interface ExcludedDataDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  heading: string;
  description: string;
  items: readonly { heading: string; description: string }[];
}

export function ExcludedDataDialog({ open, onOpenChange, heading, description, items }: ExcludedDataDialogProps) {
  return (
    <ModalTemplate
      open={open}
      onOpenChange={onOpenChange}
      className="sm:max-w-xl"
      heading={heading}
      description={description}
      titleIcon={<Info className="h-5 w-5 text-info" />}
    >
      {items.map(item => (
        <ModalTemplateSection key={item.heading} {...item} className="rounded-lg" />
      ))}
    </ModalTemplate>
  );
}
