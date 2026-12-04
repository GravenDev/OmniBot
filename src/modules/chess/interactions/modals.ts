import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

interface OneFieldModal {
  customId: string;
  title: string;
  label: string;
  fieldId: string;
  placeholder: string;
  maxLength: number;
  required: boolean;
  /** Prefilled answer, when there is one. */
  value?: string | null | undefined;
}

/** A modal asking for one short line: a move, a range, a username. */
export function oneFieldModal(modal: OneFieldModal): ModalBuilder {
  const input = new TextInputBuilder()
    .setCustomId(modal.fieldId)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(modal.placeholder)
    .setMaxLength(modal.maxLength)
    .setRequired(modal.required);
  if (modal.value) input.setValue(modal.value);
  return new ModalBuilder()
    .setCustomId(modal.customId)
    .setTitle(modal.title)
    .addLabelComponents(
      new LabelBuilder({ label: modal.label }).setTextInputComponent(input)
    );
}
