# Комплексное ТЗ RAVDIC, редакция 3.0 — сверка 28.12.2026
Это промежуточный аудит; старое ТЗ дополнено последующими решениями владельца по версиям/маршрутам, но не заявляется полное коммерческое завершение. Мобильная сборка 0.4.1+8 уже запущена на проверенном исходнике, не изменяем её. Рабочий сайт и деньги не трогаем до отдельного согласования.

| Этап из §20 | Статус | Подтверждение / следующий проверяемый шаг |
|---|---|---|
| 1 Аудит | Частично протестирован | 15 реальных ответов старого APK подтверждены владельцем; GenAPI v29, четыре отдельно согласованных media-теста и Web/Deep Research успешны. Нет полного окончательного подтверждения тарифных единиц всех моделей и дополнительных режимов. |
| 2 Серверный каталог | Частично реализован | Действующий серверный textCatalog (15, 4 семейства, стабильные IDs) и отдельный media catalog. Этот изолированный SQL-кандидат администрируемого каталога актуализирован под v29, но не развёрнут и не соединён с dispatch/тарификацией. |
| 3 RAVDIC Account | Частично протестирован | Единый Supabase Auth, Google/MFA/профиль, CAPTCHA, native flow в 145 тестах. Новый отправитель Brevo подтверждён; SMTP ключ требует телефона, владелец отложил. Физический вход, общие сессии, recovery и глобальный запрет требуют проверок. |
| 4 Финансы | Частично реализован | Существующее ядро и защищённый просмотр; общий provider prepaid guard для media, не единый RAVDIC Wallet. Формулы утверждены: 0,005 ₽/1000 уникальных тарифицируемых токенов, 5% нетокенных затрат. Подготовить точные unit/version bindings и конкурентные синтетические reserve/settle/refund тесты. Не включать реальные платежи и не конвертировать старые кредиты. |
| 5 AI Gateway | Частично протестирован | GenAPI v29, Research v9, actual text/media/research provider samples. Text/Research/Multi owner gate; media registered eligible + freshness/reservation + max 250 ₽. Product access, commercial billing, advanced media и полный workflow остаются отдельными. |
| 6 Мобильное | Кандидат протестирован | 145 Flutter, analyzer, PostgreSQL и Kotlin PASS; физическое устройство pending. |
| 7 Синхронизация | Кандидат протестирован | mobile server-primary chats/tasks/projects/templates, encrypted read-only cache, CAS, own deletion and guard. Нет доказательства mobile ↔ web единого хранилища; physical cross-device pending. |
| 8 Инструменты | Частично протестирован | Recraft, GenAPI TTS, Gemini Omni text/image video, Tavily/Research — реальные диагностические samples; video/audio player, legacy Runway/Eleven special modes и общий gallery требуют проверки. Не повторять платные тесты автоматически. |
| 9 Admin | Частично реализован | RAVDIC main: защищённые продуктовые права, read-only finance, аналитика/CMS/support; актуальный AI catalog admin ещё isolated candidate. Need exact permission gating/CAS and price audit before runtime binding. |
| 10 Android | В работе | Release run 52179987237, integrated checks 52179987189, branch gate exact commit 351526ed9; проверить подпись/файл, затем телефон. |
| 11 Веб | Отложен до успешной физической проверки APK | Не менять живой сайт. Подготовительные non-production проверки допустимы; нужен реальный web parity and wallet integration. |
| 12 Финальный аудит | Не завершён | Пройти end-to-end account, media, finance, web↔mobile, security and restore; ни одна непроверенная возможность не объявляется готовой к эксплуатации. |

Источник доказательств: RAVDIC-Corporation main 1b1129d49ac551622302501e8bebfc4fa1b4c7ba, docs/production-review-20261227-ru.md; AI_Studio3.0 integrated 43c7b3c6e1aba2cf5a55a33f55287793e338744a five server workflows PASS; AI-Studio-App verified d5f2b55af2e10d5bd1a1b2574ac9c1b3de184955 CI 52170748356 PASS. ТЗ редакции 3.0 §1–23; последующие изменения согласованы владельцем. 
