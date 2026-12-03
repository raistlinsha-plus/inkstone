//! Small native reference loop. The parent owns the scripted provider and tools.
//! Consecutive lines contain a verb, a tab and a JSON payload on one line.
use std::io::{self, BufRead, Write};

fn request(input: &mut impl BufRead, kind: &str, payload: &str) -> io::Result<(String, String)> {
    println!("{kind}\t{payload}");
    io::stdout().flush()?;
    let mut line = String::new();
    if input.read_line(&mut line)? == 0 {
        return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "host closed"));
    }
    let (kind, value) = line
        .trim_end()
        .split_once('\t')
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid host reply"))?;
    Ok((kind.to_owned(), value.to_owned()))
}

fn main() -> io::Result<()> {
    let mut input = io::stdin().lock();
    let mut observation = "null".to_owned();
    loop {
        let (action, args) = request(&mut input, "NEXT", &observation)?;
        match action.as_str() {
            "DONE" | "STOP" => return Ok(()),
            "PAUSE" => {
                let (decision, _) = request(&mut input, "RESUME", "null")?;
                if decision != "GRANTED" {
                    return Ok(());
                }
            }
            "TOOL" => {
                let (status, result) = request(&mut input, "CALL", &args)?;
                match status.as_str() {
                    "RESULT" => observation = result,
                    "STOP" => return Ok(()),
                    _ => return Err(io::Error::other("unexpected tool result")),
                }
            }
            _ => return Err(io::Error::other("unexpected model action")),
        }
    }
}
