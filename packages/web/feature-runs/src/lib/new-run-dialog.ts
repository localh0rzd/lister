import { Component, inject, signal } from '@angular/core';
import {
  FormField,
  form,
  submit,
  validateStandardSchema,
} from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import { MatCheckbox } from '@angular/material/checkbox';
import {
  MAT_DIALOG_DATA,
  MatDialogActions,
  MatDialogClose,
  MatDialogContent,
  MatDialogRef,
  MatDialogTitle,
} from '@angular/material/dialog';
import { MatError, MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { titleSchema } from '@lister/shared/sync-protocol';

export interface NewRunDialogData {
  title: string;
}

export interface NewRunDialogResult {
  title: string;
  /** "Keep this run": it clears when everything is checked off instead of finishing (D30). */
  persistent: boolean;
}

/**
 * Asks for the new run's title and whether to keep it (D30). It closes with both, or
 * `undefined` when cancelled. The title is validated with the schema the server applies.
 */
@Component({
  selector: 'lister-new-run-dialog',
  imports: [
    FormField,
    MatButton,
    MatCheckbox,
    MatDialogActions,
    MatDialogClose,
    MatDialogContent,
    MatDialogTitle,
    MatError,
    MatFormField,
    MatInput,
    MatLabel,
  ],
  templateUrl: './new-run-dialog.html',
  styleUrl: './new-run-dialog.scss',
})
export class NewRunDialog {
  private readonly data = inject<NewRunDialogData>(MAT_DIALOG_DATA);
  private readonly dialog =
    inject<MatDialogRef<NewRunDialog, NewRunDialogResult>>(MatDialogRef);

  private readonly model = signal({ title: this.data.title });
  protected readonly persistent = signal(false);
  protected readonly runForm = form(this.model, (path) => {
    validateStandardSchema(path.title, titleSchema);
  });

  protected save(event: Event): void {
    event.preventDefault();
    void submit(this.runForm, async () => {
      this.dialog.close({
        title: this.model().title.trim(),
        persistent: this.persistent(),
      });
    });
  }
}
