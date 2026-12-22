interface RecentRow {
  id: string;
  title: string;
  fallback: Resource;
}

@Entry
@Component
struct ChatCard {
  @LocalStorageProp('wide') wide: boolean = false;
  @LocalStorageProp('id1') id1: string = '';
  @LocalStorageProp('id2') id2: string = '';
  @LocalStorageProp('id3') id3: string = '';
  @LocalStorageProp('title1') title1: string = '';
  @LocalStorageProp('title2') title2: string = '';
  @LocalStorageProp('title3') title3: string = '';

  @Builder
  action(symbol: Resource, label: Resource, actionName: string) {
    Column({ space: 2 }) {
      Image(symbol)
        .width(34)
        .height(34)
        .objectFit(ImageFit.Contain)
      Text(label)
        .fontSize(12)
        .minFontSize(9)
        .maxFontSize(12)
        .fontWeight(FontWeight.Medium)
        .fontColor($r('sys.color.ohos_id_color_text_primary'))
        .maxLines(1)
    }
    .width('50%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
    .onClick(() => {
      postCardAction(this, {
        action: 'router',
        abilityName: 'EntryAbility',
        params: { shortcut: actionName }
      });
    })
  }

  @Builder
  recent($$: RecentRow) {
    Row({ space: 6 }) {
      Text($$.title || $$.fallback)
        .fontColor($r('sys.color.ohos_id_color_text_primary'))
        .fontSize(13)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .layoutWeight(1)
      Text('›')
        .fontSize(16)
        .fontColor($r('sys.color.ohos_id_color_text_secondary'))
    }
    .height('24%')
    .width('100%')
    .onClick(() => {
      if ($$.id) {
        postCardAction(this, {
          action: 'router',
          abilityName: 'EntryAbility',
          params: { sessionId: $$.id }
        });
      }
    })
  }

  build() {
    Row() {
      Column() {
        Row() {
          this.action($r('app.media.shortcut_new_chat'), $r('app.string.shortcut_new_chat'), 'new-chat')
          this.action($r('app.media.shortcut_voice'), $r('app.string.shortcut_voice'), 'voice')
        }
        .height('50%')
        .width('100%')
        Row() {
          this.action($r('app.media.shortcut_scan'), $r('app.string.card_text'), 'scan')
          this.action($r('app.media.card_document'), $r('app.string.card_document'), 'scan-document')
        }
        .height('50%')
        .width('100%')
      }
      .height('100%')
      .width(this.wide ? '49%' : '100%')
      if (this.wide) {
        Divider()
          .vertical(true)
          .height('76%')
          .color($r('sys.color.ohos_id_color_list_separator'))
        Column() {
          Text($r('app.string.card_recents'))
            .height('24%')
            .fontSize(12)
            .fontWeight(FontWeight.Medium)
            .fontColor($r('sys.color.ohos_id_color_text_secondary'))
          if (this.id1) {
            this.recent({ id: this.id1, title: this.title1, fallback: $r('app.string.card_first') })
          } else {
            Text($r('app.string.card_empty'))
              .fontSize(13)
              .height('60%')
              .fontColor($r('sys.color.ohos_id_color_text_secondary'))
          }
          if (this.id2) {
            this.recent({ id: this.id2, title: this.title2, fallback: $r('app.string.card_second') })
          }
          if (this.id3) {
            this.recent({ id: this.id3, title: this.title3, fallback: $r('app.string.card_third') })
          }
        }
        .alignItems(HorizontalAlign.Start)
        .layoutWeight(1)
        .height('100%')
        .padding({ left: 12, right: 8 })
      }
    }
    .width('100%')
    .height('100%')
    .padding(8)
    // 背板交给桌面绘制，组件不覆盖系统的模糊材质或普通背板。
    .backgroundColor(Color.Transparent)
  }
}
