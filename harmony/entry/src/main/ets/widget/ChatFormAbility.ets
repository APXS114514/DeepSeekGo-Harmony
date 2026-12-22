import { Want } from '@kit.AbilityKit';
import { FormExtensionAbility, formBindingData, formInfo, formProvider } from '@kit.FormKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { isWideCard, loadCard, recordCard } from './RecentChats';

export default class ChatFormAbility extends FormExtensionAbility {
  onAddForm(want: Want): formBindingData.FormBindingData {
    const id = want.parameters?.[formInfo.FormParam.IDENTITY_KEY];
    const wide = Number(want.parameters?.[formInfo.FormParam.DIMENSION_KEY]) === formInfo.FormDimension.Dimension_2_4;
    if (typeof id === 'string') {
      recordCard(this.context, id, wide);
    }
    return loadCard(this.context, wide);
  }

  onUpdateForm(formId: string): void {
    const wide = isWideCard(this.context, formId);
    formProvider.updateForm(formId, loadCard(this.context, wide)).catch(() => {
      hilog.warn(0, 'PocketChat', 'Cannot update home screen widget');
    });
  }

  onRemoveForm(formId: string): void {
    recordCard(this.context, formId, false);
  }
}
