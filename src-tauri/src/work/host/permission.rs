//! Shipped native copy only. A model can propose an action, never a warning
//! or a consent label. Keep cancel and consequences visible in every locale.
pub(super) struct Copy {
    pub title: &'static str,
    pub risk: &'static str,
    pub service: &'static str,
    pub scope: &'static str,
    pub goal: &'static str,
    pub allow: &'static str,
    pub cancel: &'static str,
    pub once: &'static str,
    pub single: &'static str,
}
pub(super) fn copy(locale: &str) -> Copy {
    let [title,risk,service,scope,goal,allow,cancel,once,single]=match locale {
        "zh-TW"=>["開啟完全授權？","本機目前工作對話可直接使用帳戶的檔案（含空間外）、網路、任意終端命令及系統允許的應用程式，不逐步詢問。可能刪除資料、對外傳送或操作已登入帳戶，部分動作無法復原。","工具結果會送至","切換對話、空間、服務、憑證，或鎖定、退出、撤回時失效。系統驗證須本人處理。緊急停止","目前目標","瞭解風險並開啟","取消","允許這次電腦操作？","僅允許這次"],
        "en"=>["Enable full access?","For this work conversation only, the assistant may use your account’s files (including outside the space), network, arbitrary terminal commands and apps allowed by macOS without asking each time. It may delete or transmit data and operate signed-in accounts. Some actions cannot be undone.","Tool results will go to","Switching conversations, spaces, services or credentials, locking, quitting or revoking ends access. You handle system authentication. Emergency stop","Goal","Accept risk and enable","Cancel","Allow this computer action?","Allow once"],
        "ja"=>["フルアクセスを許可しますか？","現在の作業会話に限り、スペース外を含むファイル、ネットワーク、任意の端末コマンド、OS が許可したアプリを確認なしで使用できます。データの削除・外部送信やログイン済みアカウントの操作が可能で、取り消せない場合があります。","ツールの結果の送信先","会話・スペース・サービス・認証情報の変更、ロック、終了、取り消しで無効になります。システム認証はご本人が行ってください。緊急停止","目的","リスクを理解して許可","キャンセル","この操作を許可しますか？","今回のみ許可"],
        "ko"=>["전체 접근을 허용할까요?","현재 작업 대화에서만 매번 묻지 않고 공간 밖 파일, 네트워크, 임의의 터미널 명령 및 OS에서 허용한 앱을 사용할 수 있습니다. 데이터 삭제·외부 전송 및 로그인된 계정 조작이 가능하며, 일부 작업은 되돌릴 수 없습니다.","도구 결과 전송 대상","대화·공간·서비스·인증 정보 변경, 잠금, 종료 또는 철회 시 권한이 만료됩니다. 시스템 인증은 직접 해야 합니다. 긴급 중지","목표","위험을 이해하고 허용","취소","이번 컴퓨터 작업을 허용할까요?","한 번만 허용"],
        "de"=>["Vollzugriff aktivieren?","Nur in diesem Arbeitsdialog sind Dateien des Kontos (auch außerhalb des Bereichs), Netzwerk, beliebige Terminalbefehle und vom System erlaubte Apps ohne Rückfrage zugänglich. Daten können gelöscht oder versendet und angemeldete Konten bedient werden. Manche Aktionen sind unumkehrbar.","Empfänger der Werkzeugergebnisse","Der Zugriff endet bei Wechsel von Dialog, Bereich, Dienst oder Zugangsdaten, beim Sperren, Beenden oder Widerruf. Die Systemanmeldung übernehmen Sie. Notstopp","Ziel","Risiko akzeptieren und aktivieren","Abbrechen","Diesen Vorgang erlauben?","Einmal erlauben"],
        "es"=>["¿Activar el acceso completo?","Solo en esta conversación se podrán usar sin más avisos archivos de la cuenta (también fuera del espacio), la red, cualquier comando de terminal y las aplicaciones permitidas por el sistema. Se podrán borrar o enviar datos y usar cuentas abiertas. Algunas acciones son irreversibles.","Los resultados se enviarán a","El acceso termina al cambiar de conversación, espacio, servicio o credenciales, bloquear, salir o revocar. La autenticación del sistema es personal. Parada de emergencia","Objetivo","Aceptar el riesgo y activar","Cancelar","¿Permitir esta acción en el equipo?","Permitir una vez"],
        "fr"=>["Activer l’accès complet ?","Dans cette conversation uniquement, l’assistant pourra utiliser sans autre confirmation les fichiers du compte (même hors de l’espace), le réseau, toute commande de terminal et les applications autorisées par le système. Il pourra supprimer ou transmettre des données et utiliser vos comptes connectés. Certaines actions sont irréversibles.","Destinataire des résultats des outils","L’accès expire au changement de conversation, d’espace, de service ou d’identifiants, au verrouillage, à la fermeture ou à la révocation. L’authentification système vous appartient. Arrêt d’urgence","Objectif","Accepter le risque et activer","Annuler","Autoriser cette opération ?","Autoriser une fois"],
        _=>["开启完全授权？","仅限本机当前工作对话。助手可使用当前账户的文件（包括空间外）、网络、任意终端命令及获系统许可的应用，无需逐步确认。可能覆盖或删除文件、外发数据、操作已登录账户，且无法全部撤销。","工具结果会发送至","切换对话、空间、服务或凭据，锁屏、退出或撤回后失效。系统验证仍需本人处理。紧急停止","当前目标","了解风险并开启","取消","允许本次电脑操作？","仅允许这次"],
    };
    Copy {
        title,
        risk,
        service,
        scope,
        goal,
        allow,
        cancel,
        once,
        single,
    }
}
pub(super) fn plain(raw: &str) -> String {
    raw.chars().map(|c|if c.is_control()||matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'|'\u{200b}'..='\u{200f}'){' '}else{c}).collect()
}
impl Copy {
    pub fn message(&self, service: &str, goal: &str) -> String {
        format!(
            "{}\n\n{} {}\n\n{} ⌃⌥⌘.\n\n{} {}",
            self.risk,
            self.service,
            plain(service),
            self.scope,
            self.goal,
            plain(goal)
        )
    }
}
#[cfg(test)]
#[test]
fn every_locale_has_consequences_destination_scope_stop_and_cancel() {
    let mut titles = std::collections::HashSet::new();
    for lang in ["zh-CN", "zh-TW", "en", "ja", "ko", "es", "de", "fr"] {
        let c = copy(lang);
        let msg = c.message("model @ provider", "TASK");
        assert!(titles.insert(c.title));
        assert!(msg.contains("model @ provider") && msg.contains("TASK") && msg.contains("⌃⌥⌘."));
        assert!(
            !c.risk.is_empty()
                && !c.scope.is_empty()
                && !c.cancel.is_empty()
                && c.cancel != c.allow
        );
    }
}
