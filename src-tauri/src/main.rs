// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(desktop)]
    {
        let args: Vec<String> = std::env::args().skip(1).collect();
        if args.first().map(String::as_str) == Some("--mcp-server") {
            let config = match nevo_lib::mcp_stdio::StdioConfig::parse(&args[1..]) {
                Ok(config) => config,
                Err(error) => {
                    eprintln!("Nevo MCP server failed: {error}");
                    std::process::exit(2);
                }
            };
            if let Err(error) = nevo_lib::mcp_stdio::run(config) {
                eprintln!("Nevo MCP server failed: {error}");
                std::process::exit(1);
            }
            return;
        }
    }
    nevo_lib::run()
}
