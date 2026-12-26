<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ديوان العشيرة الرقمي — سما الروسان</title>
  <meta name="description" content="منصة التواصل، الحوكمة، التكافل المجتمعي، والخدمات — ديوان العشيرة الرقمي سما الروسان.">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="preconnect" href="https://res.cloudinary.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/style.css?v=3">
</head>
<body>
  <header class="hero">
    <div class="wrap">
      <div class="hero-top">
        <div>
          <h1>ديوان العشيرة الرقمي — سما الروسان</h1>
          <p class="hero-sub">منصة التواصل، الحوكمة، التكافل المجتمعي، والخدمات — <span id="memberMode">وضع العضو</span></p>
        </div>
        <div class="emblem" aria-hidden="true">🏛️</div>
      </div>

      <div class="search-bar">
        <input id="globalSearch" type="search" placeholder="ابحث بالرقم المرجعي، الأجهزة الطبية، المهنيين…" aria-label="بحث شامل">
        <button id="adminBtn" class="icon-btn" type="button" title="دخول الأدمن">⋮</button>
      </div>

      <nav class="nav-tabs" aria-label="أقسام المنصة">
        <button class="nav-tab active" type="button" data-tab="home">🏠 الواجهة الرئيسية</button>
        <button class="nav-tab" type="button" data-tab="diwan">🏛️ الديوان والمضافات</button>
        <button class="nav-tab" type="button" data-tab="devices">🩺 بنك الأجهزة الطبية</button>
        <button class="nav-tab" type="button" data-tab="professionals">🛠️ المهنيون والمشاريع البيتية</button>
        <button class="nav-tab" type="button" data-tab="youth">🌱 تجمع شباب سما الروسان</button>
        <button class="nav-tab" type="button" data-tab="archive">📚 الأرشيف والمكتبة</button>
      </nav>
    </div>
  </header>

  <main class="wrap main-pad">
    <div class="top-utility">
      <button id="addBtn" class="btn-bronze" type="button" hidden>+ إضافة سجل</button>
      <button id="logoutBtn" class="btn-outline" type="button" hidden>خروج الأدمن</button>
    </div>

    <!-- 1. الواجهة الرئيسية -->
    <section id="pane-home" class="pane">
      <div class="pulse-card">
        <h2>نبض المنصة اليوم</h2>
        <div class="pulse-list">
          <div class="pulse-row">
            <span>أجهزة طبية متاحة للتبرع/الإعارة</span>
            <strong id="stDevices">0</strong>
          </div>
          <div class="pulse-row">
            <span>المهنيون والمشاريع البيتية المسجلة</span>
            <strong id="stPros">0</strong>
          </div>
          <div class="pulse-row">
            <span>الاستبيانات وقرارات التصويت النشطة</span>
            <strong id="stPolls">0</strong>
          </div>
          <div class="pulse-row">
            <span>مواد الأرشيف والمكتبة المفهرسة</span>
            <strong id="stArchive">0</strong>
          </div>
        </div>
      </div>

      <div class="info-card">
        <div class="info-title">🩺 التكافل الصحي</div>
        <div id="homeDevCount" class="big-num">0</div>
        <p class="muted">جهاز طبي متاح للحجز المباشر</p>
      </div>
    </section>

    <!-- 2. الديوان والمضافات -->
    <section id="pane-diwan" class="pane" hidden>
      <div class="pill-stack">
        <button class="pill-btn active" type="button" data-diwan="events">📅 المناسبات والإعلانات</button>
        <button class="pill-btn" type="button" data-diwan="customs">📜 قانون العشائر والأعراف</button>
        <button class="pill-btn" type="button" data-diwan="papers">👑 الأوراق النقاشية الملكية</button>
      </div>
      <div id="diwanBox" class="info-card">
        <p class="muted">لا توجد مناسبات أو إعلانات حاليًا.</p>
      </div>
    </section>

    <!-- 3. بنك الأجهزة الطبية -->
    <section id="pane-devices" class="pane" hidden>
      <div class="section-cta">
        <button id="openDevBtn" class="btn-bronze" type="button" hidden>+ أعلن عن جهاز طبي (تبرع أو إعارة)</button>
      </div>
      <div class="form-card stack">
        <label for="devQ">بحث باسم الجهاز</label>
        <input id="devQ" type="search" placeholder="مثال: كرسي متحرك، سرير، أكسجين…">
        <label for="devCat">نوع الجهاز</label>
        <select id="devCat">
          <option value="">جميع الأجهزة</option>
          <option value="تنفس وأكسجين">تنفس وأكسجين</option>
          <option value="حركة وتنقل">حركة وتنقل</option>
          <option value="قياس ومتابعة">قياس ومتابعة</option>
          <option value="عناية منزلية">عناية منزلية</option>
        </select>
        <label for="devAvail">الحالة</label>
        <select id="devAvail" class="accent-ring">
          <option value="">الكل</option>
          <option value="available">متاح</option>
          <option value="reserved">محجوز</option>
          <option value="loaned">مُعار</option>
        </select>
      </div>
      <p id="devStatus" class="status-msg"></p>
      <div id="devGrid" class="cards-grid"></div>
    </section>

    <!-- 4. المهنيون والمشاريع البيتية -->
    <section id="pane-professionals" class="pane" hidden>
      <div class="section-head">
        <p class="muted">مهن وحرف ومشاريع الطبخ المنزلي والولائم والمونة.</p>
        <button id="openProBtn" class="btn-bronze" type="button" hidden>+ أضف مهنيًا أو مشروعًا بيتيًا</button>
      </div>
      <div class="form-card stack">
        <label for="proQ">بحث بالاسم أو الخدمة</label>
        <input id="proQ" type="search" placeholder="ابحث بالاسم أو نوع الخدمة…">
        <label for="proType">التصنيف</label>
        <select id="proType">
          <option value="">جميع التصنيفات</option>
          <option value="professional">مهني / حرفي</option>
          <option value="home_business">مشروع بيتي</option>
        </select>
      </div>
      <p id="proStatus" class="status-msg"></p>
      <div id="proGrid" class="cards-grid"></div>
    </section>

    <!-- 5. تجمع شباب سما الروسان -->
    <section id="pane-youth" class="pane" hidden>
      <div class="soft-card">
        <h2>🌱 تجمع شباب سما الروسان</h2>
        <p class="muted">مبادرات تطوعية، خدمة عامة، تعليم، بيئة، ودعم طاقات شباب البلدة.</p>
        <div class="counter-box">
          <span>عداد مبادرات التجمع</span>
          <strong id="stYouth">0</strong>
        </div>
      </div>

      <h3 class="sub-heading">💡 أفكار ومبادرات التجمع (تصويت وتأييد)</h3>
      <form id="ideaForm" class="form-card stack">
        <h4>اقترح فكرة أو مبادرة جديدة</h4>
        <label for="yTitle">عنوان الفكرة أو المبادرة</label>
        <input id="yTitle" maxlength="180" required placeholder="عنوان الفكرة أو المبادرة…">
        <label for="yPillar">المحور</label>
        <select id="yPillar">
          <option value="heritage_pitch">مبادرة التراث</option>
          <option value="student_fund">صندوق الطلبة</option>
          <option value="tree_planting">التشجير</option>
          <option value="survey">مسح واستبيان</option>
        </select>
        <label for="ySummary">وصف مختصر للفكرة</label>
        <textarea id="ySummary" rows="3" placeholder="اشرح الفكرة وكيف تفيد التجمع أو البلدة…"></textarea>
        <button class="btn-bronze" type="submit">اقترح فكرة</button>
      </form>
      <div id="youthGrid" class="cards-grid"></div>

      <form id="volForm" class="form-card stack">
        <h4>🙋 انضم كمتطوع في التجمع</h4>
        <label for="volName">الاسم الكامل</label>
        <input id="volName" placeholder="اكتب اسمك">
        <label for="volPhone">رقم الهاتف</label>
        <input id="volPhone" dir="ltr" placeholder="07XXXXXXXX">
        <label for="volField">المجال المفضل</label>
        <select id="volField">
          <option value="التطوع والخدمة الميدانية">التطوع والخدمة الميدانية</option>
          <option value="التنظيم والإعلام">التنظيم والإعلام</option>
          <option value="التشجير والبيئة">التشجير والبيئة</option>
          <option value="المبادرات التعليمية">المبادرات التعليمية</option>
        </select>
        <label for="volSkills">ملاحظات أو مهارات</label>
        <textarea id="volSkills" rows="2" placeholder="شاركنا مهاراتك أو اهتماماتك…"></textarea>
        <button class="btn-outline" type="submit">إرسال طلب التطوع</button>
      </form>
    </section>

    <!-- 6. الأرشيف والمكتبة -->
    <section id="pane-archive" class="pane" hidden>
      <div class="pill-wrap" id="kindPills">
        <button class="pill-btn active" type="button" data-kind="">فهرس الكل</button>
        <button class="pill-btn" type="button" data-kind="IMG">📷 أرشيف مصوّر</button>
        <button class="pill-btn" type="button" data-kind="VID">🎬 أرشيف متلفز / فيديوهات</button>
        <button class="pill-btn" type="button" data-kind="AUD">🎙️ أرشيف مسموع</button>
        <button class="pill-btn" type="button" data-kind="DOC">📄 أرشيف مكتوب</button>
      </div>
      <div class="form-card stack">
        <label for="q">بحث في الفهرس (عنوان / رقم مرجعي / وصف)</label>
        <input id="q" type="search" placeholder="مثال: SR-TV-001 أو كلمة مفتاحية…">
        <label for="topic">فهرس الموضوع</label>
        <select id="topic"><option value="">جميع الموضوعات</option></select>
        <label for="era">فهرس الفترة الزمنية</label>
        <select id="era"><option value="">جميع الفترات</option></select>
      </div>
      <p id="status" class="status-msg"></p>
      <div id="grid" class="cards-grid"></div>
      <nav id="pager" class="pager"></nav>
    </section>
  </main>

  <!-- نوافذ الأدمن والإضافة -->
  <dialog id="loginDlg" class="dlg">
    <form id="loginForm" method="dialog" class="stack">
      <h3>دخول الأدمن</h3>
      <label for="tokenInput">كلمة سر الأدمن</label>
      <input id="tokenInput" type="password" dir="ltr" required>
      <p id="loginErr" class="err"></p>
      <div class="row">
        <button class="btn-bronze" type="submit">دخول</button>
        <button class="btn-outline" type="button" data-close>إلغاء</button>
      </div>
    </form>
  </dialog>

  <dialog id="addDlg" class="dlg wide">
    <form id="addForm" method="dialog" class="stack">
      <h3>إضافة سجل إلى الأرشيف</h3>
      <div class="two">
        <div><label for="fKind">النوع</label>
          <select id="fKind"><option value="IMG">📷 صور (SR-IMG)</option><option value="VID">🎥 فيديو يوتيوب (SR-VID)</option></select></div>
        <div><label for="fDate">التاريخ</label><input id="fDate" placeholder="مثال: 1985"></div>
      </div>
      <div class="two">
        <div><label for="fTopic">الموضوع</label><select id="fTopic"></select></div>
        <div><label for="fEra">الفترة</label><select id="fEra"></select></div>
      </div>
      <label for="fTitle">العنوان</label><input id="fTitle" required>
      <label for="fDesc">الوصف</label><textarea id="fDesc" rows="3"></textarea>
      <div id="grpImg" class="stack">
        <label for="fFiles">صور — تُرفع إلى Cloudinary</label>
        <input id="fFiles" type="file" accept="image/*" multiple>
        <div id="upList"></div>
      </div>
      <div id="grpVid" class="stack" hidden>
        <label for="fYt">رابط يوتيوب</label><input id="fYt" type="url" dir="ltr">
      </div>
      <p id="addErr" class="err"></p>
      <div class="row">
        <button id="saveBtn" class="btn-bronze" type="submit">حفظ</button>
        <button class="btn-outline" type="button" data-close>إلغاء</button>
      </div>
    </form>
  </dialog>

  <dialog id="devDlg" class="dlg wide">
    <form id="devForm" method="dialog" class="stack">
      <h3>إضافة جهاز طبي</h3>
      <label for="dName">اسم الجهاز</label><input id="dName" required>
      <div class="two">
        <div><label for="dCat">التصنيف</label><input id="dCat"></div>
        <div><label for="dAvail">التوفر</label>
          <select id="dAvail"><option value="available">متاح</option><option value="reserved">محجوز</option><option value="loaned">مُعار</option></select></div>
      </div>
      <label for="dContact">التواصل</label><input id="dContact">
      <label for="dLoc">موقع الاستلام</label><input id="dLoc">
      <label for="dNotes">ملاحظات</label><textarea id="dNotes" rows="2"></textarea>
      <p id="devErr" class="err"></p>
      <div class="row">
        <button class="btn-bronze" type="submit">حفظ</button>
        <button class="btn-outline" type="button" data-close>إلغاء</button>
      </div>
    </form>
  </dialog>

  <dialog id="proDlg" class="dlg wide">
    <form id="proForm" method="dialog" class="stack">
      <h3>إضافة مهني أو مشروع بيتي</h3>
      <label for="pName">الاسم</label><input id="pName" required>
      <div class="two">
        <div><label for="pSpec">التخصص</label><input id="pSpec" required></div>
        <div><label for="pType">النوع</label>
          <select id="pType"><option value="professional">مهني / حرفي</option><option value="home_business">مشروع بيتي</option></select></div>
      </div>
      <label for="pArea">المنطقة</label><input id="pArea">
      <label for="pContact">التواصل</label><input id="pContact">
      <label for="pDesc">الوصف</label><textarea id="pDesc" rows="2"></textarea>
      <p id="proErr" class="err"></p>
      <div class="row">
        <button class="btn-bronze" type="submit">حفظ</button>
        <button class="btn-outline" type="button" data-close>إلغاء</button>
      </div>
    </form>
  </dialog>

  <dialog id="lbDlg" class="dlg lb">
    <button class="btn-outline" type="button" data-close>✕ إغلاق</button>
    <img id="lbImg" alt="">
  </dialog>

  <div id="toast" class="toast" hidden></div>
  <script src="/app.js?v=3" defer></script>
</body>
</html>
