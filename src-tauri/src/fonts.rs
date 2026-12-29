use super::*;
use worker::{capture, Cancel};
impl Studio {
    fn fonts(&self) -> Res<Vec<V>> {
        let mut fonts = vec![
            json!({"id":"","family":"","label":"默认字体","source":"默认"}),
            json!({"id":"smiley","family":"Smiley Sans","label":"得意黑 · Smiley Sans","source":"内置","file":self.runtime.join("SmileySans-Oblique.ttf"),"slant":"OBLIQUE","weight":"NORMAL"}),
        ];
        let dir = self.home.join("fonts");
        let custom = load(&dir.join("library.json"), json!([]))?;
        for f in custom.as_array().ok_or("字体索引错误。")? {
            let p = dir.join(name(text(&f["file"]))?);
            if p.is_file() && !p.is_symlink() {
                let mut entry = f.clone();
                entry["file"] = json!(p);
                fonts.push(entry)
            }
        }
        Ok(fonts)
    }
    pub(super) fn prepare_fonts(&self) -> Res<()> {
        let mut files = vec![];
        let mut styles = vec![];
        let c = self.settings.read().unwrap();
        let id = text(&c["videoFont"]);
        let mut family = id.strip_prefix("system:").unwrap_or("").to_owned();
        for f in self.fonts()? {
            if f["id"] == id {
                family = text(&f["family"]).to_owned()
            }
            if f["file"].is_string() {
                files.push(f["file"].clone());
                styles.push(f)
            }
        }
        let p = self.home.join("fonts/runtime.json");
        let data = json!({"family":family,"files":files,"styles":styles});
        if load(&p, V::Null).ok() != Some(data.clone()) {
            save(&p, &data)?
        }
        Ok(())
    }
    pub(super) fn font_css(&self, id: &str) -> Res<String> {
        if id.is_empty() {
            return Ok(
                ":root{--studio-ui-font:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif}"
                    .into(),
            );
        }
        let src = if let Some(font) = id.strip_prefix("system:") {
            if font.contains(['{', '}', ';', '\n']) {
                return Err("字体名无效。".into());
            }
            format!("local({})", json!(font))
        } else {
            let f = self
                .fonts()?
                .into_iter()
                .find(|f| f["id"] == id)
                .ok_or("无此字体。")?;
            let path = Path::new(text(&f["file"]));
            let url = self.media.file(
                path,
                if path.extension().is_some_and(|s| s == "otf") {
                    "font/otf"
                } else {
                    "font/ttf"
                },
            )?;
            format!("url('{url}')")
        };
        Ok(format!("@font-face{{font-family:'Studio Selected';src:{src};font-display:swap}}:root{{--studio-ui-font:'Studio Selected',-apple-system,sans-serif}}"))
    }
    pub(super) fn list_fonts(&self) -> Res<V> {
        let mut fonts = self.fonts()?;
        for f in &mut fonts {
            f.as_object_mut().unwrap().remove("file");
        }
        if let Ok(V::Array(families)) = self.helper("studio_fonts.py", &V::Null) {
            for family in families {
                fonts.push(json!({"id":format!("system:{}",text(&family)),"family":family,"label":family,"source":"系统"}))
            }
        }
        Ok(json!(fonts))
    }
    pub(super) fn import_font(&self) -> Res<V> {
        let Some(p) = rfd::FileDialog::new()
            .add_filter("字体", &["otf", "ttf"])
            .pick_file()
        else {
            return Ok(V::Null);
        };
        let ext = p
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        if !matches!(ext.as_str(), "ttf" | "otf") || p.metadata()?.len() > 40 << 20 {
            return Err("请选择不超过 40 MiB 的字体。".into());
        }
        let mut cmd = self.command(&self.home, "studio_fonts.py", "font")?;
        let mut item: V =
            serde_json::from_str(capture(cmd.arg(&p), vec![], &Cancel::default(), 20)?.trim())?;
        let bytes = fs::read(&p)?;
        let id = hash(&bytes);
        let _guard = self.write.lock().unwrap();
        let dir = self.home.join("fonts");
        let file = dir.join("library.json");
        let mut list = load(&file, json!([]))?;
        let items = list.as_array_mut().ok_or("字体索引错误。")?;
        if !items.iter().any(|f| f["id"] == id) {
            let base = format!("{id}.{ext}");
            atomic(&dir.join(&base), &bytes)?;
            merge(&mut item, &json!({"id":id,"file":base,"source":"已导入"}));
            items.push(item);
            save(&file, &list)?;
        }
        self.prepare_fonts()?;
        Ok(json!({"id":id,"fonts":self.list_fonts()?}))
    }
}
