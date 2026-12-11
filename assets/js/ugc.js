(function () {
  const directorForm = document.getElementById("ugc-director-form");
  const briefForm = document.getElementById("ugc-brief-form");

  const presets = {
    "External client": "",
    "Cheap Ticket Finder": "Cheap Ticket Finder",
    "BrandLinker Spark": "BrandLinker Spark",
    SheRides: "SheRides",
    "BrandLinker Dubai": "BrandLinker Dubai",
    "HelmWash BD": "HelmWash BD",
  };

  function setText(id, value) {
    const node = document.getElementById(id);
    if (node) node.textContent = value || "";
  }

  function fillList(id, items) {
    const list = document.getElementById(id);
    if (!list) return;
    list.replaceChildren();
    (items || []).forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      list.appendChild(li);
    });
  }

  if (directorForm) {
    const sector = document.getElementById("director-sector");
    const brand = document.getElementById("director-brand");
    const dubaiNote = document.getElementById("dubai-note");
    const fallbackNote = document.getElementById("director-fallback");
    const results = document.getElementById("director-results");
    const status = document.getElementById("director-status");
    const submit = document.getElementById("director-submit");
    let lastPreset = "";

    const syncSector = () => {
      const next = Object.prototype.hasOwnProperty.call(presets, sector.value)
        ? presets[sector.value]
        : "";
      if (!brand.value.trim() || brand.value === lastPreset) brand.value = next;
      lastPreset = next;
      if (dubaiNote) dubaiNote.hidden = sector.value !== "BrandLinker Dubai";
    };

    sector.addEventListener("change", syncSector);

    directorForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!directorForm.checkValidity()) {
        directorForm.reportValidity();
        return;
      }
      status.textContent = "";
      submit.disabled = true;
      directorForm.setAttribute("aria-busy", "true");
      try {
        const response = await fetch("/api/ugc-director", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sector: sector.value,
            brand: brand.value.trim(),
            product: document.getElementById("director-product").value.trim(),
            audience: document.getElementById("director-audience").value.trim(),
            language: document.getElementById("director-language").value,
          }),
        });
        const data = await response.json();
        if (!response.ok || !data || data.ok !== true) {
          status.textContent = (data && data.error) || "The director could not draft that. Try again.";
          return;
        }
        const language = document.getElementById("director-language").value;
        results.lang = language === "Bangla" ? "bn" : "en";
        results.hidden = false;
        const placeholder = document.getElementById("director-placeholder");
        if (placeholder) placeholder.hidden = true;
        fillList("director-hooks", data.hooks);
        setText("director-script", data.script_30s);
        fillList("director-shots", data.shot_list);
        setText("director-summary", data.brief_summary);
        fallbackNote.hidden = data.mode !== "fallback";
      } catch (err) {
        status.textContent = "The director could not be reached. Check the connection and try again.";
      } finally {
        submit.disabled = false;
        directorForm.removeAttribute("aria-busy");
      }
    });
  }

  if (briefForm) {
    const panel = document.getElementById("brief-panel");
    const success = document.getElementById("brief-success");
    const status = document.getElementById("brief-status");
    const submit = document.getElementById("brief-submit");
    const fieldMap = {
      brandName: "brief-brand-error",
      contact: "brief-contact-error",
      sectorProduct: "brief-sector-error",
      goal: "brief-goal-error",
      format: "brief-format-error",
      notes: "brief-notes-error",
    };

    const clearErrors = () => {
      Object.keys(fieldMap).forEach((key) => setText(fieldMap[key], ""));
      status.textContent = "";
    };

    briefForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      clearErrors();
      if (!briefForm.checkValidity()) {
        briefForm.reportValidity();
        return;
      }
      submit.disabled = true;
      briefForm.setAttribute("aria-busy", "true");
      try {
        const response = await fetch("/api/ugc-brief", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            brandName: document.getElementById("brief-brand").value.trim(),
            contact: document.getElementById("brief-contact").value.trim(),
            sectorProduct: document.getElementById("brief-sector").value.trim(),
            goal: document.getElementById("brief-goal").value.trim(),
            format: document.getElementById("brief-format").value,
            notes: document.getElementById("brief-notes").value.trim(),
          }),
        });
        const data = await response.json();
        if (!response.ok || !data || data.ok !== true) {
          const fields = (data && data.fields) || {};
          Object.keys(fieldMap).forEach((key) => {
            if (fields[key]) setText(fieldMap[key], fields[key]);
          });
          status.textContent = (data && data.error) || "The brief could not be sent.";
          return;
        }
        setText("brief-reference", data.referenceId);
        const storage = document.getElementById("brief-storage");
        if (data.storage === "log") {
          storage.textContent = "Received. This preview is storing the brief in the server log until Supabase or Vercel Blob is connected. Your reference ID is still valid.";
        } else {
          storage.textContent = "Saved. Keep this reference ID with the brief.";
        }
        panel.hidden = true;
        success.hidden = false;
      } catch (err) {
        status.textContent = "The brief could not be sent. Check the connection and try again.";
      } finally {
        submit.disabled = false;
        briefForm.removeAttribute("aria-busy");
      }
    });

    const another = document.getElementById("brief-another");
    if (another) {
      another.addEventListener("click", () => {
        briefForm.reset();
        clearErrors();
        success.hidden = true;
        panel.hidden = false;
      });
    }

    const copy = document.getElementById("brief-copy");
    if (copy) {
      copy.addEventListener("click", async () => {
        const id = document.getElementById("brief-reference").textContent.trim();
        try {
          await navigator.clipboard.writeText(id);
          copy.querySelector("span").textContent = "Copied";
        } catch (err) {
          copy.querySelector("span").textContent = "Copy it from above";
        }
      });
    }
  }
})();
