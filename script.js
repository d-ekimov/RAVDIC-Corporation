
/* ========================================
   RAVDIC CORPORATION
   Official Website — v1.2
   International Language System
   ======================================== */

"use strict";

document.addEventListener("DOMContentLoaded", () => {

    const menuToggle = document.getElementById("menuToggle");
    const navigation = document.getElementById("navigation");
    const currentYear = document.getElementById("currentYear");
    const header = document.querySelector(".header");

    const languageButtons =
        document.querySelectorAll(".language-button");

    const translations =
        window.RAVDIC_TRANSLATIONS || {};

    const STORAGE_KEY = "ravdic_language";

    let currentLanguage = "ru";

    /* ========================================
       ОПРЕДЕЛЕНИЕ ЯЗЫКА
       ======================================== */

    function detectLanguage() {

        try {

            const savedLanguage =
                localStorage.getItem(STORAGE_KEY);

            if (
                savedLanguage === "ru" ||
                savedLanguage === "en"
            ) {
                return savedLanguage;
            }

        } catch (error) {

            console.warn(
                "RAVDIC: Language storage unavailable."
            );

        }

        const browserLanguage =
            (navigator.language || "ru").toLowerCase();

        return browserLanguage.startsWith("ru")
            ? "ru"
            : "en";
    }

    /* ========================================
       ПОЛУЧЕНИЕ ПЕРЕВОДА
       ======================================== */

    function translate(key) {

        return translations[currentLanguage]?.[key]
            ?? translations.ru?.[key]
            ?? null;
    }

    /* ========================================
       МОБИЛЬНОЕ МЕНЮ
       ======================================== */

    function updateMenuLabel() {

        if (!menuToggle || !navigation) return;

        const isOpen =
            navigation.classList.contains("active");

        const key = isOpen
            ? "menu.close"
            : "menu.open";

        const fallback = currentLanguage === "en"
            ? (isOpen ? "Close menu" : "Open menu")
            : (isOpen ? "Закрыть меню" : "Открыть меню");

        menuToggle.setAttribute(
            "aria-label",
            translate(key) || fallback
        );
    }

    function setMenuState(isOpen) {

        if (!menuToggle || !navigation) return;

        navigation.classList.toggle("active", isOpen);

        menuToggle.setAttribute(
            "aria-expanded",
            String(isOpen)
        );

        menuToggle.textContent = isOpen ? "✕" : "☰";

        updateMenuLabel();
    }

    if (menuToggle && navigation) {

        menuToggle.setAttribute(
            "aria-controls",
            "navigation"
        );

        menuToggle.addEventListener("click", () => {

            const isOpen =
                navigation.classList.contains("active");

            setMenuState(!isOpen);

        });

        navigation.querySelectorAll("a").forEach(link => {

            link.addEventListener("click", () => {
                setMenuState(false);
            });

        });

        document.addEventListener("click", event => {

            if (
                !navigation.contains(event.target) &&
                !menuToggle.contains(event.target)
            ) {
                setMenuState(false);
            }

        });

        document.addEventListener("keydown", event => {

            if (
                event.key === "Escape" &&
                navigation.classList.contains("active")
            ) {
                setMenuState(false);
                menuToggle.focus();
            }

        });

        const desktopQuery =
            window.matchMedia("(min-width: 1101px)");

        desktopQuery.addEventListener("change", event => {

            if (event.matches) {
                setMenuState(false);
            }

        });

    }

    /* ========================================
       ПЕРЕКЛЮЧЕНИЕ ЯЗЫКА
       ======================================== */

    function applyLanguage(language, save = true) {

        if (language !== "ru" && language !== "en") {
            return;
        }

        if (!translations[language]) {

            console.warn(
                "RAVDIC: Translation dictionary unavailable."
            );

            return;
        }

        currentLanguage = language;

        /* Язык документа */

        document.documentElement.lang = language;

        /* Перевод всех элементов */

        document.querySelectorAll("[data-i18n]")
            .forEach(element => {

                const key = element.dataset.i18n;
                const translatedText = translate(key);

                if (typeof translatedText === "string") {

                    element.textContent = translatedText;

                }

            });

        /* Обновление метаданных */

        const metaDescription =
            document.querySelector(
                'meta[name="description"]'
            );

        const description =
            translate("meta.description");

        if (metaDescription && description) {

            metaDescription.setAttribute(
                "content",
                description
            );

        }

        /* Подсветка выбранного языка */

        languageButtons.forEach(button => {

            const isActive =
                button.dataset.lang === language;

            button.classList.toggle(
                "active",
                isActive
            );

            button.setAttribute(
                "aria-pressed",
                String(isActive)
            );

        });

        /* Перевод подписи мобильного меню */

        updateMenuLabel();

        /* Сохранение выбора пользователя */

        if (save) {

            try {

                localStorage.setItem(
                    STORAGE_KEY,
                    language
                );

            } catch (error) {

                console.warn(
                    "RAVDIC: Unable to save language."
                );

            }

        }

        /* Событие для будущих модулей сайта */

        document.dispatchEvent(
            new CustomEvent(
                "ravdic:languageChanged",
                {
                    detail: {
                        language: currentLanguage
                    }
                }
            )
        );

        console.info(
            "RAVDIC: Language set to " +
            language.toUpperCase()
        );
    }

    /* Обработка кнопок RU / EN */

    languageButtons.forEach(button => {

        button.addEventListener("click", () => {

            applyLanguage(button.dataset.lang);

        });

    });

    /* Синхронизация между вкладками */

    window.addEventListener("storage", event => {

        if (
            event.key === STORAGE_KEY &&
            (
                event.newValue === "ru" ||
                event.newValue === "en"
            )
        ) {

            applyLanguage(event.newValue, false);

        }

    });

    /* ========================================
       ОБЩИЙ ЯЗЫКОВОЙ API
       Для будущих страниц RAVDIC
       ======================================== */

    window.RAVDIC_I18N = {

        getLanguage() {
            return currentLanguage;
        },

        setLanguage(language) {
            applyLanguage(language);
        },

        translate(key) {
            return translate(key) ?? key;
        }

    };

    /* ========================================
       АВТОМАТИЧЕСКОЕ ОБНОВЛЕНИЕ ГОДА
       ======================================== */

    if (currentYear) {

        currentYear.textContent =
            new Date().getFullYear();

    }

    /* ========================================
       ПОДСВЕТКА АКТИВНОГО РАЗДЕЛА
       ======================================== */

    const sections =
        document.querySelectorAll("main section[id]");

    const navLinks =
        document.querySelectorAll(".navigation a");

    function updateActiveSection() {

        let activeId = "home";

        const offset =
            (header ? header.offsetHeight : 80) + 40;

        sections.forEach(section => {

            if (
                section.getBoundingClientRect().top <= offset
            ) {

                activeId = section.id;

            }

        });

        const pageBottom =
            window.scrollY + window.innerHeight >=
            document.documentElement.scrollHeight - 5;

        if (pageBottom && sections.length) {

            activeId =
                sections[sections.length - 1].id;

        }

        navLinks.forEach(link => {

            const isActive =
                link.getAttribute("href") === "#" + activeId;

            link.style.color =
                isActive ? "#BC65FF" : "";

            if (isActive) {

                link.setAttribute(
                    "aria-current",
                    "location"
                );

            } else {

                link.removeAttribute("aria-current");

            }

        });

    }

    /* ========================================
       ЭФФЕКТЫ ПРИ ПРОКРУТКЕ
       ======================================== */

    function updateHeader() {

        if (!header) return;

        header.style.boxShadow =
            window.scrollY > 30
                ? "0 5px 30px rgba(124, 34, 232, 0.12)"
                : "none";

    }

    let scrollScheduled = false;

    window.addEventListener("scroll", () => {

        if (scrollScheduled) return;

        scrollScheduled = true;

        window.requestAnimationFrame(() => {

            updateHeader();
            updateActiveSection();

            scrollScheduled = false;

        });

    }, { passive: true });

    window.addEventListener(
        "resize",
        updateActiveSection
    );

    /* ========================================
       ПЛАВНОЕ ПОЯВЛЕНИЕ ЭЛЕМЕНТОВ
       ======================================== */

    const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
    ).matches;

    if (
        !reducedMotion &&
        "IntersectionObserver" in window &&
        typeof Element.prototype.animate === "function"
    ) {

        const animatedElements =
            document.querySelectorAll(
                ".section h2, " +
                ".section-description, " +
                ".product-card, " +
                ".support-card, " +
                ".empty-state"
            );

        const observer = new IntersectionObserver(
            entries => {

                entries.forEach(entry => {

                    if (!entry.isIntersecting) return;

                    entry.target.animate(
                        [
                            {
                                opacity: 0,
                                translate: "0 20px"
                            },
                            {
                                opacity: 1,
                                translate: "0 0"
                            }
                        ],
                        {
                            duration: 550,
                            easing: "ease-out"
                        }
                    );

                    observer.unobserve(entry.target);

                });

            },
            {
                threshold: 0.1
            }
        );

        animatedElements.forEach(element => {

            observer.observe(element);

        });

    }

    /* ========================================
       ИНИЦИАЛИЗАЦИЯ СИСТЕМЫ
       ======================================== */

    applyLanguage(detectLanguage(), false);

    updateHeader();
    updateActiveSection();

    console.info(
        "%c RAVDIC CORPORATION ",
        "background: #7C22E8;" +
        "color: white;" +
        "font-size: 20px;" +
        "font-weight: bold;" +
        "padding: 12px;"
    );

    console.info(
        "Technology for the next generation."
    );

    console.info(
        "Official Website — v1.2"
    );

    console.info(
        "RAVDIC Systems: initialized successfully."
    );

});
