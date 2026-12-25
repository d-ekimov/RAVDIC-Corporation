
/* ========================================
   RAVDIC CORPORATION
   Official Website — v0.1
   ======================================== */

"use strict";

document.addEventListener("DOMContentLoaded", () => {

    const menuToggle = document.getElementById("menuToggle");
    const navigation = document.getElementById("navigation");
    const currentYear = document.getElementById("currentYear");
    const header = document.querySelector(".header");

    /* ========================================
       Мобильное меню
       ======================================== */

    function setMenuState(isOpen) {

        if (!menuToggle || !navigation) return;

        navigation.classList.toggle("active", isOpen);

        menuToggle.setAttribute(
            "aria-expanded",
            String(isOpen)
        );

        menuToggle.setAttribute(
            "aria-label",
            isOpen ? "Закрыть меню" : "Открыть меню"
        );

        menuToggle.textContent = isOpen ? "✕" : "☰";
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

        /* Закрытие меню после выбора раздела */

        navigation.querySelectorAll("a").forEach(link => {

            link.addEventListener("click", () => {
                setMenuState(false);
            });

        });

        /* Закрытие при нажатии вне меню */

        document.addEventListener("click", event => {

            if (
                !navigation.contains(event.target) &&
                !menuToggle.contains(event.target)
            ) {
                setMenuState(false);
            }

        });

        /* Закрытие клавишей Escape */

        document.addEventListener("keydown", event => {

            if (
                event.key === "Escape" &&
                navigation.classList.contains("active")
            ) {
                setMenuState(false);
                menuToggle.focus();
            }

        });

        /* Сброс при переходе на компьютерную версию */

        const desktopQuery =
            window.matchMedia("(min-width: 1101px)");

        desktopQuery.addEventListener("change", event => {

            if (event.matches) {
                setMenuState(false);
            }

        });

    }

    /* ========================================
       Автоматическое обновление года
       ======================================== */

    if (currentYear) {
        currentYear.textContent =
            new Date().getFullYear();
    }

    /* ========================================
       Подсветка активного раздела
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
            activeId = sections[sections.length - 1].id;
        }

        navLinks.forEach(link => {

            const isActive =
                link.getAttribute("href") === "#" + activeId;

            link.style.color =
                isActive ? "#BC65FF" : "";

            if (isActive) {
                link.setAttribute("aria-current", "location");
            } else {
                link.removeAttribute("aria-current");
            }

        });

    }

    /* ========================================
       Эффекты при прокрутке
       ======================================== */

    function updateHeader() {

        if (!header) return;

        if (window.scrollY > 30) {

            header.style.boxShadow =
                "0 5px 30px rgba(124, 34, 232, 0.12)";

        } else {

            header.style.boxShadow = "none";

        }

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

    /* ========================================
       Плавное появление элементов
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
                ".empty-state"
            );

        const observer = new IntersectionObserver(
            (entries) => {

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
       Инициализация
       ======================================== */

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
        "Official Website — v0.1"
    );

    console.info(
        "RAVDIC Systems: initialized successfully."
    );

});
